import { describe, expect, test } from 'vitest'

import { CF_GEMMA, CF_GPT_OSS, CF_WHISPER, chatNeurons, Cloudflare, credentialOf, jsonIn, nextUtcDay, parseCredential, speechNeurons } from './cloudflare'
import { Groq, isRemoteError } from './groq'
import { Usage } from './usage'

const ACCOUNT = '0123456789abcdef0123456789abcdef'
const TOKEN = 'cf_token_abcdefghijklmnop'
const CREDENTIAL = `${ACCOUNT}:${TOKEN}`
const ask = { messages: [{ role: 'user' as const, content: 'hi' }], temperature: 0, maxTokens: 10 }

type Impl = (url: string, init: RequestInit) => Promise<Response>

function make(impl: Impl, credential: () => string | undefined = () => CREDENTIAL) {
  let t = Date.UTC(2026, 11, 16, 10, 0, 0)
  const usage = new Usage(undefined, () => t)
  const calls: { url: string; init: RequestInit }[] = []
  const cf = new Cloudflare({
    credential,
    usage,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return impl(url, init)
    }) as unknown as typeof fetch,
    now: () => t,
  })
  return { cf, usage, calls, tick: (ms: number) => (t += ms), at: () => t }
}

const whisperBody = (text: string, language = 'ru') =>
  JSON.stringify({
    success: true,
    result: {
      text,
      transcription_info: { language, duration: 6 },
      segments: [{ start: 0, end: 5.5, text, avg_logprob: -0.2, no_speech_prob: 0.01, compression_ratio: 1.2, words: [{ word: 'Привет', start: 0.1, end: 0.6 }] }],
    },
  })
const chatBody = (content: string) => JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 100 } })

describe('the key', () => {
  test('the account and the token go together, and only when both look right', () => {
    expect(credentialOf(` ${ACCOUNT.toUpperCase()} `, ` ${TOKEN} `)).toBe(CREDENTIAL)
    expect(credentialOf('nope', TOKEN)).toBe('')
    expect(credentialOf(ACCOUNT, 'short')).toBe('')
    expect(parseCredential(CREDENTIAL)).toEqual({ account: ACCOUNT, token: TOKEN })
    expect(parseCredential('gsk_abc')).toBeUndefined()
  })

  test('the check asks the model list of the account with the token', async () => {
    const { cf, calls } = make(async () => new Response('{}', { status: 200 }))
    expect(await cf.check(CREDENTIAL)).toBe('ok')
    expect(calls[0]!.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/models/search?per_page=1`)
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`)
    expect(calls[0]!.init.redirect).toBe('error')
    const refused = make(async () => new Response('', { status: 403 }))
    expect(await refused.cf.check(CREDENTIAL)).toBe('bad')
  })
})

describe('speech', () => {
  test('Whisper turbo gets the sound in base64, the language and the names; answers as Groq does', async () => {
    const { cf, calls, usage } = make(async () => new Response(whisperBody('Привет, мир.'), { status: 200 }))
    const heard = await cf.transcribe({ model: 'whisper-large-v3', audio: new Uint8Array([1, 2, 3]), mime: 'audio/wav', name: 'p.wav', seconds: 6, language: 'ru', prompt: 'Kryakl.' })
    expect(calls[0]!.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/${CF_WHISPER}`)
    const sent = JSON.parse(calls[0]!.init.body as string)
    expect(sent).toMatchObject({ audio: 'AQID', language: 'ru', initial_prompt: 'Kryakl.' })
    expect(heard).toMatchObject({ text: 'Привет, мир.', language: 'ru', seconds: 6 })
    expect(heard.segments[0]).toMatchObject({ avgLogprob: -0.2, noSpeech: 0.01 })
    // Six seconds of sound: a tenth of a minute's 46.63 neurons.
    expect(usage.last(CF_WHISPER, 60_000).tokens).toBeCloseTo(4.66, 1)
  })

  test('the free day spent puts Cloudflare out until 00:00 UTC, with no request meanwhile', async () => {
    const { cf, calls, at } = make(async () => new Response('{"errors":[{"code":4006,"message":"you have used up your daily free allocation of 10,000 neurons"}]}', { status: 429 }))
    const error = await cf.transcribe({ model: 'whisper-large-v3', audio: new Uint8Array([1]), mime: 'audio/wav', name: 'p.wav', seconds: 2 }).catch(e => e)
    expect(isRemoteError(error) && error.fault).toBe('limit')
    expect(cf.waitFor()).toBe(nextUtcDay(at()) - at())
    expect(cf.open).toBe(false)
    await cf.ask('check', ask).catch(() => undefined)
    expect(calls).toHaveLength(1)
  })
})

describe('language models', () => {
  test('Gemma first with thinking off; a JSON answer taken out of its fence', async () => {
    const { cf, calls } = make(async () => new Response(chatBody('```json\n{"corrected":"I go","note":""}\n```'), { status: 200 }))
    const answer = await cf.ask('check', { ...ask, schema: { name: 'check', schema: { type: 'object' } } })
    expect(answer).toMatchObject({ content: '{"corrected":"I go","note":""}', model: CF_GEMMA })
    const sent = JSON.parse(calls[0]!.init.body as string)
    expect(sent.model).toBe(CF_GEMMA)
    expect(sent.chat_template_kwargs).toEqual({ enable_thinking: false })
    expect(sent.messages.at(-1).content).toContain('JSON schema')
  })

  test('an answer with no JSON moves on to gpt-oss', async () => {
    let n = 0
    const { cf, calls } = make(async () => new Response(chatBody(++n === 1 ? 'Sure! Here it is' : '{"items":[]}'), { status: 200 }))
    const answer = await cf.ask('translate', { ...ask, schema: { name: 'batch', schema: {} } })
    expect(answer.model).toBe(CF_GPT_OSS)
    expect(JSON.parse(calls[1]!.init.body as string).reasoning_effort).toBe('low')
  })

  test('neurons are counted by each model’s price', () => {
    expect(chatNeurons(CF_GEMMA, 1_000_000, 0)).toBe(9091)
    expect(speechNeurons(60)).toBeCloseTo(46.63)
    expect(jsonIn('no json here')).toBe('')
  })
})

describe('Groq hands over to Cloudflare', () => {
  function pair(groqImpl: Impl, cfImpl: Impl, groqKey: string | undefined = 'gsk_abcdefgh12345678', cloudFirst = false) {
    const c = make(cfImpl)
    const groqCalls: string[] = []
    const groq = new Groq({
      key: () => groqKey,
      usage: new Usage(),
      backup: c.cf,
      cloudFirst: () => cloudFirst,
      fetch: (async (url: string, init: RequestInit) => {
        groqCalls.push(url)
        return groqImpl(url, init)
      }) as unknown as typeof fetch,
      now: c.at,
      sleep: async () => undefined,
    })
    return { groq, cf: c, groqCalls }
  }
  const phrase = { model: 'whisper-large-v3', audio: new Uint8Array([1]), mime: 'audio/wav', name: 'p.wav', seconds: 3 }
  const recording = { ...phrase, model: 'whisper-large-v3-turbo' }

  test('a phrase Groq refuses for its day goes to Cloudflare; the next one goes there at once', async () => {
    const { groq, cf, groqCalls } = pair(
      async () => new Response('', { status: 429, headers: { 'retry-after': '864' } }),
      async () => new Response(whisperBody('Привет.'), { status: 200 }),
    )
    expect(groq.waitFor(['whisper-large-v3'])).toBe(0)
    const first = await groq.transcribe(phrase)
    expect(first).toMatchObject({ text: 'Привет.', by: 'cloudflare' })
    // Groq out for 864 s and Cloudflare open: dictation does not rest, and Groq is not asked again.
    expect(groq.waitFor(['whisper-large-v3'])).toBe(0)
    await groq.transcribe(phrase)
    expect(groqCalls).toHaveLength(1)
    expect(cf.calls).toHaveLength(2)
  })

  test('both out: the wait is Groq’s own', async () => {
    const { groq } = pair(
      async () => new Response('', { status: 429, headers: { 'retry-after': '864' } }),
      async () => new Response('{"errors":[{"code":4006}]}', { status: 429 }),
    )
    const error = await groq.transcribe(phrase).catch(e => e)
    expect(isRemoteError(error) && error.fault).toBe('limit')
    expect(groq.waitFor(['whisper-large-v3'])).toBe(864_000)
  })

  test('with no Groq key, Cloudflare does everything', async () => {
    const { groq, groqCalls } = pair(
      async () => new Response('', { status: 500 }),
      async () => new Response(chatBody('hello'), { status: 200 }),
      '',
    )
    expect(groq.ready).toBe(true)
    expect((await groq.ask('talk', ask)).content).toBe('hello')
    expect(groqCalls).toHaveLength(0)
  })

  test('a Groq fault other than its limit is not handed over', async () => {
    const { groq, cf } = pair(
      async () => new Response('', { status: 401 }),
      async () => new Response(chatBody('hello'), { status: 200 }),
    )
    const error = await groq.ask('check', ask).catch(e => e)
    expect(error.fault).toBe('key')
    expect(cf.calls).toHaveLength(0)
  })

  test('Cloudflare first: Groq is not asked while Cloudflare answers', async () => {
    const { groq, groqCalls } = pair(
      async () => new Response('', { status: 500 }),
      async () => new Response(whisperBody('Привет.'), { status: 200 }),
      'gsk_abcdefgh12345678',
      true,
    )
    expect(await groq.transcribe(recording)).toMatchObject({ text: 'Привет.', by: 'cloudflare' })
    expect(groqCalls).toHaveLength(0)
  })

  test('Cloudflare first, but a dictated phrase goes to Groq while its day lasts: it answers far sooner', async () => {
    const { groq, cf, groqCalls } = pair(
      async (_url, init) => {
        // Groq's day out after the first phrase.
        return groqCalls.length > 1 ? new Response('', { status: 429, headers: { 'retry-after': '864' } }) : new Response(JSON.stringify({ text: 'Hello.', language: 'english', duration: 3 }), { status: 200 })
      },
      async () => new Response(whisperBody('Привет.'), { status: 200 }),
      'gsk_abcdefgh12345678',
      true,
    )
    expect(groq.backupFirst(['whisper-large-v3'])).toBe(false)
    expect(await groq.transcribe(phrase)).toMatchObject({ by: 'groq' })
    expect(cf.calls).toHaveLength(0)
    expect(await groq.transcribe(phrase)).toMatchObject({ by: 'cloudflare' })
    // Groq out now: the next phrase goes to Cloudflare at once, cut into its shorter pieces.
    expect(groq.backupFirst(['whisper-large-v3'])).toBe(true)
    await groq.transcribe(phrase)
    expect(groqCalls).toHaveLength(2)
    expect(cf.calls).toHaveLength(2)
  })

  test('Cloudflare first, its day out: Groq takes the phrase, and the next goes straight to Groq', async () => {
    const { groq, cf, groqCalls } = pair(
      async () => new Response(JSON.stringify({ text: 'Hello.', language: 'english', duration: 3 }), { status: 200 }),
      async () => new Response('{"errors":[{"code":4006}]}', { status: 429 }),
      'gsk_abcdefgh12345678',
      true,
    )
    expect(await groq.transcribe(recording)).toMatchObject({ text: 'Hello.', by: 'groq' })
    await groq.transcribe(recording)
    expect(cf.calls).toHaveLength(1)
    expect(groqCalls).toHaveLength(2)
  })
})
