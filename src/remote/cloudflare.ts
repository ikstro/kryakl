// Cloudflare Workers AI with the person's own account (2026-12-16, the owner:
// "100 фраз в день это совсем мало", then "добавляем бесплатный Cloudflare …
// чтобы работали все сервисы на них"). Groq's free plan gives each speech model
// 100 requests a day since 2026-12-15; Cloudflare's gives 10,000 "neurons" a
// day, reset at 00:00 UTC, shared by every model: Whisper large-v3 turbo costs
// 46.63 a minute of sound, so a day holds about 214 minutes of speech (some
// 1,800 phrases of 7 s), less what the language models spend
// (developers.cloudflare.com/workers-ai/platform/pricing, read 2026-12-16).
// Cloudflare says it does not train on what is sent and keeps nothing once
// answered (workers-ai/platform/privacy), every model used here is marked
// "zero data retention".
//
// Taken out the same day for speech (1.6–3.9 s a phrase) and brought back on
// 2026-12-17 in place of the paid DeepInfra (the owner: a shared product must
// not ask for a dollar): Kryakl asks it what Groq cannot do just now (its
// limit out). Texts always: translation, Check my English, Talk, text editing,
// by Gemma 4 26B first (measured that day on the owner's account, 20 texts with
// mistakes and 8 right ones through Kryakl's prompts: all caught, none
// changed, notes in Russian, 1.3 s a text, 1.0 s a translation, 2.9 neurons a
// check; gpt-oss-120b the same answers in 7.9 s, so it only stands behind).
// A dictated phrase only where no speech engine runs here (groq.ts
// `speechBackup`): with one, this computer hears it far sooner.
//
// The key is an API token with Workers AI's permission and the account's id,
// kept together as "<account>:<token>" in the encrypted store (keys.ts). Only
// the main process calls it; the token goes in the Authorization header to
// api.cloudflare.com alone, and a redirect is an error.

import { parseCredential } from './cfkey'
import type { Usage } from './usage'
import { languageCode, RemoteError, stripFence, type ChatAnswer, type ChatAsk, type Heard, type RemoteChat, type RemoteJob, type Segment, type TranscribeAsk, type Word } from './groq'

export { credentialOf, parseCredential } from './cfkey'

export const CLOUDFLARE_HOST = 'api.cloudflare.com'
const BASE = `https://${CLOUDFLARE_HOST}/client/v4/accounts`

export const CF_WHISPER = '@cf/openai/whisper-large-v3-turbo'
export const CF_GEMMA = '@cf/google/gemma-4-26b-a4b-it'
export const CF_GPT_OSS = '@cf/openai/gpt-oss-120b'

/** The language models for each job, the first one first; the next takes over when one fails its JSON or is busy. */
export const CF_CHAT: Readonly<Record<RemoteJob, readonly string[]>> = {
  translate: [CF_GEMMA, CF_GPT_OSS],
  check: [CF_GEMMA, CF_GPT_OSS],
  talk: [CF_GEMMA, CF_GPT_OSS],
  edit: [CF_GEMMA, CF_GPT_OSS],
}

/** The model that reads a screenshot's text (Gemma 4 sees pictures). */
export const CF_VISION = CF_GEMMA

export const CF_MODELS: readonly string[] = [CF_WHISPER, CF_GEMMA, CF_GPT_OSS]

/** The free day and what each model costs of it (neurons), from Cloudflare's pricing page of 2026-12-16. */
export const CF_FREE = { neuronsPerDay: 10_000 } as const
export const SPEECH_PER_MINUTE = 46.63
const TOKENS: Readonly<Record<string, { in: number; out: number }>> = {
  [CF_GEMMA]: { in: 9091, out: 27273 },
  [CF_GPT_OSS]: { in: 31818, out: 68182 },
}

/** The neurons a minute of sound costs Whisper turbo. */
export const speechNeurons = (seconds: number) => (Math.max(0, seconds) / 60) * SPEECH_PER_MINUTE
/** The neurons of a language model's answer. */
export function chatNeurons(model: string, input: number, output: number): number {
  const rate = TOKENS[model] ?? TOKENS[CF_GPT_OSS]!
  return (input * rate.in + output * rate.out) / 1_000_000
}

/** The room gpt-oss spends reasoning before it answers (low effort). */
const REASONING_ROOM = 512
const VISION_TOKENS = 900
const READ_PROMPT =
  'Transcribe all text in this screenshot exactly as it appears, line by line, top to bottom. Keep each screen line on its own line, keep indents, keep the original language and spelling, do not translate, do not fix mistakes, do not add anything. Output only the text.'

/** Cloudflare's request body at most (base64 makes sound a third larger): a longer recording piece goes by Groq or this computer. */
export const MAX_AUDIO_BYTES = 18 * 1024 * 1024

/** The next 00:00 UTC after `now`, when Cloudflare's free day starts again. */
export function nextUtcDay(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

/** The JSON object in a model's answer: a fence taken off, the first `{` to the last `}`; '' when there is none. */
export function jsonIn(content: string): string {
  const text = stripFence(content.trim())
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return ''
  const json = text.slice(a, b + 1)
  try {
    JSON.parse(json)
    return json
  } catch {
    return ''
  }
}

export type CloudflareOptions = {
  /** "<account>:<token>" as the store keeps it. */
  credential: () => string | undefined
  usage: Usage
  fetch?: typeof fetch
  say?: (message: string) => void
  now?: () => number
}

const num = (value: unknown, otherwise = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : otherwise)

/** Per model, how its reasoning is kept short and out of the answer. */
function modelFields(model: string): Record<string, unknown> {
  if (model === CF_GPT_OSS) return { reasoning_effort: 'low' }
  if (model === CF_GEMMA) return { chat_template_kwargs: { enable_thinking: false } }
  return {}
}

export class Cloudflare implements RemoteChat {
  readonly name = 'Cloudflare'
  private readonly request: typeof fetch
  private readonly now: () => number
  /** Until when the free day is out (every model shares it); 0 when it is not. */
  private outUntil = 0

  constructor(private readonly o: CloudflareOptions) {
    this.request = o.fetch ?? fetch
    this.now = o.now ?? Date.now
  }

  /** Whether an account and a token are saved. */
  get ready(): boolean {
    return !!parseCredential(this.o.credential())
  }

  /** Ms until the free day comes back, 0 when it has room now. */
  waitFor(): number {
    return Math.max(0, this.outUntil - this.now())
  }

  /** Whether the day has room and a key is saved: what Groq's limit hands over to. */
  get open(): boolean {
    return this.ready && this.waitFor() === 0
  }

  /** When the free day starts again (ms since the epoch). */
  get resets(): number {
    return nextUtcDay(this.now())
  }

  /** Asks Cloudflare whether the account and token work: its model list answers before anything of the person's is sent. */
  async check(credential: string, timeoutMs = 10_000): Promise<'ok' | 'bad' | 'offline'> {
    const c = parseCredential(credential)
    if (!c) return 'bad'
    try {
      const response = await this.request(`${BASE}/${c.account}/ai/models/search?search=gemma-4&per_page=1`, {
        headers: { authorization: `Bearer ${c.token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (response.ok) return 'ok'
      return response.status === 400 || response.status === 401 || response.status === 403 || response.status === 404 ? 'bad' : 'offline'
    } catch {
      return 'offline'
    }
  }

  /** Speech into text by Whisper large-v3 turbo, answered as Groq's is (the words, the language, each segment and how sure it was). */
  async transcribe(ask: TranscribeAsk): Promise<Heard> {
    if (!ask.audio.byteLength) throw new Error('No sound was recorded.')
    if (ask.audio.byteLength > MAX_AUDIO_BYTES) throw new RemoteError('limit', 'The recording is too long for one request to Cloudflare.', 0, 'Cloudflare')
    const body = () =>
      JSON.stringify({
        audio: Buffer.from(ask.audio).toString('base64'),
        ...(ask.language ? { language: ask.language } : {}),
        ...(ask.prompt ? { initial_prompt: ask.prompt } : {}),
        beam_size: 5,
        condition_on_previous_text: false,
      })
    const response = await this.send(CF_WHISPER, `/ai/run/${CF_WHISPER}`, body, ask.signal, ask.timeoutMs ?? 30_000)
    const data = (await response.json().catch(() => undefined)) as { result?: Record<string, unknown> } | undefined
    const raw = data?.result ?? {}
    const info = (raw.transcription_info ?? {}) as Record<string, unknown>
    const seconds = num(info.duration, ask.seconds)
    this.spent(CF_WHISPER, speechNeurons(seconds), seconds)
    const list = Array.isArray(raw.segments) ? (raw.segments as Record<string, unknown>[]) : []
    const segments: Segment[] = list.map(s => ({
      start: num(s.start),
      end: num(s.end),
      text: typeof s.text === 'string' ? s.text : '',
      avgLogprob: num(s.avg_logprob),
      noSpeech: num(s.no_speech_prob),
      compression: num(s.compression_ratio),
    }))
    const words: Word[] = ask.words
      ? list.flatMap(s => (Array.isArray(s.words) ? (s.words as Record<string, unknown>[]) : [])).map(w => ({ word: typeof w.word === 'string' ? w.word : '', start: num(w.start), end: num(w.end) })).filter(w => w.word)
      : []
    const text = typeof raw.text === 'string' ? raw.text.trim() : segments.map(s => s.text.trim()).join(' ').trim()
    return { text, language: languageCode(info.language) || ask.language || '', seconds, segments, words, by: 'Cloudflare' }
  }

  /** A language model's answer for `job`, the next model asked when one breaks its JSON or is busy. */
  async ask(job: RemoteJob, ask: ChatAsk): Promise<ChatAnswer> {
    let last: unknown
    for (const model of CF_CHAT[job]) {
      try {
        return await this.chat(model, ask)
      } catch (error) {
        // The day is every model's: only a broken answer or a busy model moves on to the next.
        if (!(error instanceof RemoteError) || (error.fault !== 'format' && error.fault !== 'server')) throw error
        last = error
      }
    }
    throw last
  }

  /** A screenshot's text read by Gemma 4, its lines as on the screen; `cut` when the answer ran out of room. */
  async readImage(ask: { png: Uint8Array; signal?: AbortSignal; timeoutMs?: number }): Promise<{ text: string; cut: boolean }> {
    const model = CF_VISION
    const url = `data:image/png;base64,${Buffer.from(ask.png).toString('base64')}`
    const body = () =>
      JSON.stringify({
        model,
        temperature: 0,
        max_completion_tokens: VISION_TOKENS,
        ...modelFields(model),
        messages: [{ role: 'user', content: [{ type: 'text', text: READ_PROMPT }, { type: 'image_url', image_url: { url } }] }],
      })
    const answer = await this.completion(model, body, ask.signal, ask.timeoutMs ?? 30_000)
    return { text: stripFence(answer.content), cut: answer.cut }
  }

  private async chat(model: string, ask: ChatAsk): Promise<ChatAnswer> {
    // The strict schema is taken by all three models here (measured 2026-12-17, 38 of 38 answers valid) and
    // thinking is off by the template's own switch: with it on, Gemma spent the whole answer thinking (10 of 10
    // cut and empty). The answer's object is still taken out of whatever may be round it.
    const body = () =>
      JSON.stringify({
        model,
        messages: ask.messages,
        temperature: ask.temperature,
        max_completion_tokens: ask.maxTokens + (model === CF_GPT_OSS ? REASONING_ROOM : 0),
        ...modelFields(model),
        ...(ask.schema ? { response_format: { type: 'json_schema', json_schema: { name: ask.schema.name, strict: true, schema: ask.schema.schema } } } : {}),
      })
    const answer = await this.completion(model, body, ask.signal, ask.timeoutMs ?? 30_000)
    if (!ask.schema) return answer
    const json = jsonIn(answer.content)
    if (!json) throw new RemoteError('format', 'Cloudflare’s model gave an answer in the wrong form.', undefined, 'Cloudflare')
    return { ...answer, content: json }
  }

  private async completion(model: string, body: () => string, signal: AbortSignal | undefined, timeoutMs: number): Promise<ChatAnswer> {
    const response = await this.send(model, '/ai/v1/chat/completions', body, signal, timeoutMs)
    const data = (await response.json().catch(() => undefined)) as
      | { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[]; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown; neurons?: unknown } }
      | undefined
    const input = num(data?.usage?.prompt_tokens)
    const output = num(data?.usage?.completion_tokens, Math.max(0, num(data?.usage?.total_tokens) - input))
    // Cloudflare says what the request cost (usage.neurons); counted by the price list when it does not.
    this.spent(model, num(data?.usage?.neurons, chatNeurons(model, input, output)))
    const choice = data?.choices?.[0]
    const content = typeof choice?.message?.content === 'string' ? choice.message.content : ''
    return { content, model, cut: choice?.finish_reason === 'length' }
  }

  /** What a request cost of the free day, in neurons (Usage's `tokens`), and its sound. */
  private spent(model: string, neurons: number, seconds = 0): void {
    this.o.usage.add(model, { requests: 1, tokens: Math.round(neurons * 100) / 100, seconds })
  }

  /** One request; the faults named as Groq's are, so the jobs handle both alike. */
  private async send(model: string, route: string, body: () => BodyInit, signal: AbortSignal | undefined, timeoutMs: number): Promise<Response> {
    const c = parseCredential(this.o.credential())
    if (!c) throw new RemoteError('nokey', 'No Cloudflare key is saved.', undefined, 'Cloudflare')
    if (this.waitFor() > 0) throw new RemoteError('limit', 'Cloudflare’s free day is used up.', this.waitFor() / 1000, 'Cloudflare')
    const late = AbortSignal.timeout(timeoutMs)
    let response: Response
    try {
      response = await this.request(`${BASE}/${c.account}${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
        body: body(),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, late]) : late,
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error
      if (late.aborted) throw new RemoteError('timeout', 'Cloudflare did not answer in time.', undefined, 'Cloudflare')
      throw new RemoteError('offline', 'No connection to Cloudflare.', undefined, 'Cloudflare')
    }
    if (response.ok) return response
    const text = await response.text().catch(() => '')
    if (response.status === 401 || response.status === 403) throw new RemoteError('key', 'Cloudflare did not accept the saved token.', undefined, 'Cloudflare')
    // The free day spent (error 4006 "daily free allocation"), or too many at once: the day is out until 00:00 UTC, a busy minute for a minute.
    if (response.status === 429 || /4006|daily free allocation|neurons/i.test(text)) {
      const daily = /4006|daily|neurons/i.test(text)
      const until = daily ? nextUtcDay(this.now()) : this.now() + 60_000
      this.outUntil = until
      const wait = Math.round((until - this.now()) / 1000)
      this.o.usage.refused(model, wait)
      this.o.say?.(`cloudflare: ${daily ? 'the free day is used up' : 'too many requests'}, back in ${wait} s`)
      throw new RemoteError('limit', 'Cloudflare has no room left just now.', wait, 'Cloudflare')
    }
    if (response.status === 413) throw new RemoteError('limit', 'The request is too large for Cloudflare.', 0, 'Cloudflare')
    if (response.status === 400 && /json|format|schema/i.test(text)) throw new RemoteError('format', 'Cloudflare’s model gave an answer in the wrong form.', undefined, 'Cloudflare')
    this.o.say?.(`cloudflare: ${model} answered ${response.status}`)
    throw new RemoteError('server', `Cloudflare answered ${response.status}.`, undefined, 'Cloudflare')
  }
}
