// Google's Gemini with the person's own paid key (2026-12-23, the owner: "Использовать
// текущие подписки Google и OpenAI"). Google AI Pro puts $10 a month (Ultra $40 or $100)
// on the person's own Gemini API account (aistudio.google.com/docs/google-ai-plans), spent
// before the money paid in and stopped when that money is at zero. Two jobs: a dictated
// phrase by Gemini Transcribe 1, and the texts (translation, Check my English, Talk, text
// editing) by Gemini 3.5 Flash-Lite, the quick one.
//
// The key must be a paid project's: on the free tier Google learns from what is sent (why
// Gemini was turned down on 2026-11-23), on the paid one it does not. Nothing in an answer
// says which it is until the free tier's limit is hit, whose refusal names it (`free`).
//
// Only the main process calls it; the key goes in the x-goog-api-key header, never in an
// address, to generativelanguage.googleapis.com alone, and a redirect is an error. Every
// request asks Google not to store it (`store: false`).

import { jsonIn } from './cloudflare'
import { RemoteError, stripFence, type ChatAnswer, type ChatAsk, type Heard, type RemoteJob, type TranscribeAsk } from './groq'
import type { Spend } from './spend'

export const GEMINI_HOST = 'generativelanguage.googleapis.com'
const BASE = `https://${GEMINI_HOST}/v1beta`

export const GEMINI_SPEECH = 'gemini-transcribe-1'
export const GEMINI_TEXT = 'gemini-3.5-flash-lite'

/** Dollars: a minute of speech (sound in, words out), a million tokens of the text model (aistudio.google.com/docs/pricing, read 2026-12-23). */
export const PRICE = { speechMinute: 0.0019 + 0.0013, textIn: 0.3, textOut: 2.5 } as const

/** Google's request at most is 20 MB, and base64 makes the sound a third larger. */
export const MAX_AUDIO_BYTES = 14 * 1024 * 1024
/** About a hundred names help the most (Google's page on transcription). */
const NAMES_MOST = 100

/** Kryakl's languages as Gemini Transcribe names them; a phrase in one with no name here goes without a hint. */
const LOCALES: Readonly<Record<string, string>> = {
  en: 'en-US', ru: 'ru-RU', uk: 'uk-UA', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', pl: 'pl-PL', pt: 'pt-BR',
  nl: 'nl-NL', cs: 'cs-CZ', bg: 'bg-BG', ro: 'ro-RO', tr: 'tr-TR', sv: 'sv-SE', da: 'da-DK', fi: 'fi-FI', hu: 'hu-HU', el: 'el-GR',
}

/** The languages a phrase may be in, as hints; none when one of them has no name here, as a hint would then rule it out. */
export function localesOf(languages: readonly string[]): string[] {
  const out = languages.map(code => LOCALES[code])
  return out.every((l): l is string => !!l) ? out : []
}

export type GeminiOptions = {
  key: () => string | undefined
  spend: Spend
  fetch?: typeof fetch
  say?: (message: string) => void
}

type Part = { text?: unknown; thought?: unknown }
type Generated = {
  candidates?: { content?: { parts?: Part[] }; finishReason?: unknown }[]
  usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown }
}
type Interaction = { status?: unknown; steps?: { type?: unknown; content?: { type?: unknown; text?: unknown }[] }[] }

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** The words of a transcription: the text of the model's output steps. */
export function heardText(data: Interaction | undefined): string {
  return (data?.steps ?? [])
    .filter(s => s.type === 'model_output')
    .flatMap(s => s.content ?? [])
    .map(c => (c.type === 'text' && typeof c.text === 'string' ? c.text : ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

export class Gemini {
  readonly name = 'Gemini'
  private readonly request: typeof fetch

  constructor(private readonly o: GeminiOptions) {
    this.request = o.fetch ?? fetch
  }

  get ready(): boolean {
    return !!this.o.key()
  }

  /** Asks Google whether it takes `key`: its model list answers before anything of the person's is sent. */
  async check(key: string, timeoutMs = 10_000): Promise<'ok' | 'bad' | 'offline'> {
    try {
      const response = await this.request(`${BASE}/models?pageSize=1`, { headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
      if (response.ok) return 'ok'
      return response.status === 400 || response.status === 401 || response.status === 403 ? 'bad' : 'offline'
    } catch {
      return 'offline'
    }
  }

  /** Speech into text by Gemini Transcribe: the words alone (it says neither the language nor how sure it was). */
  async transcribe(ask: TranscribeAsk): Promise<Heard> {
    if (!ask.audio.byteLength) throw new Error('No sound was recorded.')
    if (ask.audio.byteLength > MAX_AUDIO_BYTES) throw new RemoteError('format', 'The recording is too long for one request to Gemini.', undefined, this.name)
    const languages = localesOf(ask.languages ?? (ask.language ? [ask.language] : []))
    const names = (ask.names ?? []).slice(0, NAMES_MOST)
    const config = { ...(languages.length ? { language_codes: languages } : {}), ...(names.length ? { custom_vocabulary: names } : {}) }
    const body = {
      model: GEMINI_SPEECH,
      store: false,
      input: [{ type: 'audio', mime_type: ask.mime, data: Buffer.from(ask.audio).toString('base64') }],
      ...(Object.keys(config).length ? { generation_config: { transcription_config: config } } : {}),
    }
    const response = await this.send('/interactions', body, ask.signal, ask.timeoutMs ?? 20_000)
    const data = (await response.json().catch(() => undefined)) as Interaction | undefined
    this.o.spend.speech(ask.seconds, (ask.seconds / 60) * PRICE.speechMinute)
    if (data?.status !== 'completed') throw new RemoteError('server', 'Gemini did not finish the phrase.', undefined, this.name)
    return { text: heardText(data), language: '', seconds: ask.seconds, segments: [], words: [], by: this.name }
  }

  /** The text model's answer for any of the jobs. */
  async ask(_job: RemoteJob, ask: ChatAsk): Promise<ChatAnswer> {
    const system = ask.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n')
    const body = {
      store: false,
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: ask.messages.filter(m => m.role !== 'system').map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      // No temperature: Google asks to leave its Gemini 3 models at their own.
      generationConfig: {
        maxOutputTokens: ask.maxTokens + 256,
        thinkingConfig: { thinkingLevel: 'MINIMAL' },
        ...(ask.schema ? { responseMimeType: 'application/json', responseJsonSchema: ask.schema.schema } : {}),
      },
    }
    const response = await this.send(`/models/${GEMINI_TEXT}:generateContent`, body, ask.signal, ask.timeoutMs ?? 30_000)
    const data = (await response.json().catch(() => undefined)) as Generated | undefined
    const used = data?.usageMetadata
    const tokensIn = num(used?.promptTokenCount)
    const tokensOut = num(used?.candidatesTokenCount) + num(used?.thoughtsTokenCount)
    this.o.spend.text(tokensIn + tokensOut, (tokensIn * PRICE.textIn + tokensOut * PRICE.textOut) / 1_000_000)
    const candidate = data?.candidates?.[0]
    const content = (candidate?.content?.parts ?? []).map(p => (typeof p.text === 'string' && p.thought !== true ? p.text : '')).join('')
    const cut = candidate?.finishReason === 'MAX_TOKENS'
    const answer = ask.schema ? jsonIn(content) : stripFence(content)
    // Nothing (Google's safety filter), or JSON cut or broken: the next service is asked.
    if (!answer) throw new RemoteError('format', 'Gemini gave no answer in the form asked.', undefined, this.name)
    return { content: answer, model: GEMINI_TEXT, cut }
  }

  private async send(route: string, body: unknown, signal: AbortSignal | undefined, timeoutMs: number): Promise<Response> {
    const key = this.o.key()
    if (!key) throw new RemoteError('nokey', 'No Gemini key is saved.', undefined, this.name)
    const late = AbortSignal.timeout(timeoutMs)
    let response: Response
    try {
      response = await this.request(`${BASE}${route}`, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, late]) : late,
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error
      if (late.aborted) throw new RemoteError('timeout', 'Gemini did not answer in time.', undefined, this.name)
      throw new RemoteError('offline', 'No connection to Gemini.', undefined, this.name)
    }
    if (response.ok) {
      this.o.spend.empty = false
      return response
    }
    const text = await response.text().catch(() => '')
    // Google's own words for the fault, never anything that was sent.
    const said = /"message":\s*"([^"]{1,200})/.exec(text)?.[1] ?? ''
    this.o.say?.(`gemini: ${route.split('/').pop()} answered ${response.status}${said ? ` (${said})` : ''}`)
    if (/API_KEY_INVALID/.test(text) || response.status === 401 || response.status === 403) throw new RemoteError('key', 'Gemini did not accept the saved key.', undefined, this.name)
    // The money paid in is spent: every key of the account stops until more is added (402; 429 in older answers).
    if (response.status === 402 || /prepa(y|id)[^"]*(deplet|exhaust)/i.test(text)) {
      this.o.spend.empty = true
      throw new RemoteError('limit', 'The Gemini account has no paid balance left.', 3600, this.name)
    }
    if (response.status === 429) {
      if (/free_tier/i.test(text)) this.o.spend.free = true
      const wait = Number(/"retryDelay":\s*"(\d+)/.exec(text)?.[1])
      throw new RemoteError('limit', 'Gemini has no room left just now.', Number.isFinite(wait) && wait > 0 ? wait : 60, this.name)
    }
    throw new RemoteError('server', `Gemini answered ${response.status}.`, undefined, this.name)
  }
}
