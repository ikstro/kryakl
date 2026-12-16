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
// Kryakl asks it what Groq cannot do just now (its limit out), or everything
// when only Cloudflare's key is saved: the same jobs, the same Whisper
// (turbo; Groq dictates with large-v3, 7.7 against 7.9 words wrong in a
// hundred on our bench, 2026-11-23), language models of their own:
// Gemma 4 26B (the family of Kryakl's own Accurate, whose prompts were made on
// it; the cheapest here, $0.10/$0.30 a million tokens) first, gpt-oss-120b
// (Groq's first for texts) after it. Not measured on Cloudflare yet.
//
// The key is an API token with Workers AI's permission and the account's id,
// kept together as "<account>:<token>" in the encrypted store (keys.ts). Only
// the main process calls it; the token goes in the Authorization header to
// api.cloudflare.com alone, and a redirect is an error.

import { parseCredential } from './cfkey'
import { billedSeconds, type Usage } from './usage'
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
const SPEECH_PER_MINUTE = 46.63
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

  /** Asks Cloudflare whether the account and token work: its model list answers before anything of the person's is sent. */
  async check(credential: string, timeoutMs = 10_000): Promise<'ok' | 'bad' | 'offline'> {
    const c = parseCredential(credential)
    if (!c) return 'bad'
    try {
      const response = await this.request(`${BASE}/${c.account}/ai/models/search?per_page=1`, {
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
    if (ask.audio.byteLength > MAX_AUDIO_BYTES) throw new RemoteError('limit', 'The recording is too long for one request to Cloudflare.', 0)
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
    this.spent(CF_WHISPER, speechNeurons(seconds), billedSeconds(seconds))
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
    return { text, language: languageCode(info.language) || ask.language || '', seconds, segments, words }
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
        max_tokens: VISION_TOKENS,
        ...modelFields(model),
        messages: [{ role: 'user', content: [{ type: 'text', text: READ_PROMPT }, { type: 'image_url', image_url: { url } }] }],
      })
    const answer = await this.completion(model, body, ask.signal, ask.timeoutMs ?? 30_000)
    return { text: stripFence(answer.content), cut: answer.cut }
  }

  private async chat(model: string, ask: ChatAsk): Promise<ChatAnswer> {
    // JSON mode is not promised for these models (workers-ai/features/json-mode): the schema is said in the
    // instructions and the answer's object taken out of whatever is round it; an answer with none is a format fault.
    const messages = ask.schema
      ? [
          ...ask.messages,
          { role: 'system' as const, content: `Answer with one JSON object only, no other text, matching this JSON schema: ${JSON.stringify(ask.schema.schema)}` },
        ]
      : ask.messages
    const body = () =>
      JSON.stringify({
        model,
        messages,
        temperature: ask.temperature,
        max_tokens: ask.maxTokens + (model === CF_GPT_OSS ? REASONING_ROOM : 0),
        ...modelFields(model),
        ...(ask.schema ? { response_format: { type: 'json_object' } } : {}),
      })
    const answer = await this.completion(model, body, ask.signal, ask.timeoutMs ?? 30_000)
    if (!ask.schema) return answer
    const json = jsonIn(answer.content)
    if (!json) throw new RemoteError('format', 'Cloudflare’s model gave an answer in the wrong form.')
    return { ...answer, content: json }
  }

  private async completion(model: string, body: () => string, signal: AbortSignal | undefined, timeoutMs: number): Promise<ChatAnswer> {
    const response = await this.send(model, '/ai/v1/chat/completions', body, signal, timeoutMs)
    const data = (await response.json().catch(() => undefined)) as
      | { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[]; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown } }
      | undefined
    const input = num(data?.usage?.prompt_tokens)
    const output = num(data?.usage?.completion_tokens, Math.max(0, num(data?.usage?.total_tokens) - input))
    this.spent(model, chatNeurons(model, input, output))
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
    if (!c) throw new RemoteError('nokey', 'No Cloudflare key is saved.')
    if (this.waitFor() > 0) throw new RemoteError('limit', 'Cloudflare’s free day is used up.', this.waitFor() / 1000)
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
      if (late.aborted) throw new RemoteError('timeout', 'Cloudflare did not answer in time.')
      throw new RemoteError('offline', 'No connection to Cloudflare.')
    }
    if (response.ok) return response
    const text = await response.text().catch(() => '')
    if (response.status === 401 || response.status === 403) throw new RemoteError('key', 'Cloudflare did not accept the saved token.')
    // The free day spent (error 4006 "daily free allocation"), or too many at once: the day is out until 00:00 UTC, a busy minute for a minute.
    if (response.status === 429 || /4006|daily free allocation|neurons/i.test(text)) {
      const daily = /4006|daily|neurons/i.test(text)
      const until = daily ? nextUtcDay(this.now()) : this.now() + 60_000
      this.outUntil = until
      const wait = Math.round((until - this.now()) / 1000)
      this.o.usage.refused(model, wait)
      this.o.say?.(`cloudflare: ${daily ? 'the free day is used up' : 'too many requests'}, back in ${wait} s`)
      throw new RemoteError('limit', 'Cloudflare has no room left just now.', wait)
    }
    if (response.status === 413) throw new RemoteError('limit', 'The request is too large for Cloudflare.', 0)
    if (response.status === 400 && /json|format|schema/i.test(text)) throw new RemoteError('format', 'Cloudflare’s model gave an answer in the wrong form.')
    this.o.say?.(`cloudflare: ${model} answered ${response.status}`)
    throw new RemoteError('server', `Cloudflare answered ${response.status}.`)
  }
}
