// The texts (translation, Check my English, Talk, text editing) by the person's own ChatGPT
// plan (2026-12-23; the sign-in is chatgptlogin.ts). Texts alone: OpenAI gives a plan no
// speech recognition. The public Responses API with the plan's token, as OpenAI's page on it
// asks (developers.openai.com/siwc/token-sharing-open-source, read 2026-12-23): nothing
// stored, the answer always streamed, no temperature or length limit, the instructions apart
// from the talk. What a plan may use is asked of OpenAI (`models`): the person picks one, or
// Kryakl takes the lightest, as a translation is waited for.

import { jsonIn } from './cloudflare'
import type { ChatGptLogin } from './chatgptlogin'
import { RemoteError, type ChatAnswer, type ChatAsk, type RemoteJob } from './groq'
import type { Spend } from './spend'

const BASE = 'https://api.openai.com/v1'
const NAME = 'ChatGPT'

export type PlanModel = { id: string; name: string }

/** The families that answer soonest, the lightest first. */
const LIGHT = [/luna|nano/i, /mini|terra/i]

/** The model for the texts: the person's while the plan has it, else the lightest family, else OpenAI's first. */
export function pickModel(models: readonly PlanModel[], picked: string): PlanModel | undefined {
  return models.find(m => m.id === picked) ?? LIGHT.map(family => models.find(m => family.test(m.id))).find(Boolean) ?? models[0]
}

/** The model list's answer: those OpenAI shows, in its order. */
export function readModels(data: unknown): PlanModel[] {
  const list = (data as { models?: unknown } | undefined)?.models
  if (!Array.isArray(list)) return []
  return (list as Record<string, unknown>[]).flatMap(m => (typeof m.slug === 'string' && m.visibility === 'list' ? [{ id: m.slug, name: typeof m.display_name === 'string' && m.display_name ? m.display_name : m.slug }] : []))
}

type Event = { type?: unknown; delta?: unknown; response?: { error?: { code?: unknown }; incomplete_details?: { reason?: unknown }; usage?: { total_tokens?: unknown } }; code?: unknown; error?: { code?: unknown } }

/** The events of a streamed answer, as they come. */
export async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Event> {
  const decoder = new TextDecoder()
  let rest = ''
  const read = function* (block: string): Generator<Event> {
    const data = block
      .split('\n')
      .filter(l => l.startsWith('data:'))
      .map(l => l.slice(5).trim())
      .join('\n')
    if (!data || data === '[DONE]') return
    try {
      yield JSON.parse(data) as Event
    } catch {
      // Not an event: the end that never comes says the answer failed.
    }
  }
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    rest = (rest + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n')
    let end: number
    while ((end = rest.indexOf('\n\n')) >= 0) {
      yield* read(rest.slice(0, end))
      rest = rest.slice(end + 2)
    }
  }
  yield* read(rest)
}

export type ChatGptOptions = {
  login: Pick<ChatGptLogin, 'connected' | 'token'>
  /** The model the person picked, '' for Kryakl's own choice. */
  model: () => string
  /** What was asked of the plan, counted here: OpenAI tells programs nothing of what is left. */
  spend?: Spend
  fetch?: typeof fetch
  say?: (message: string) => void
}

export class ChatGpt {
  readonly name = NAME
  private readonly request: typeof fetch
  private list: PlanModel[] = []
  /** Fields a model refused ("reasoning", "text"): left out for it from then on. */
  private readonly refused = new Map<string, Set<string>>()

  constructor(private readonly o: ChatGptOptions) {
    this.request = o.fetch ?? fetch
  }

  get ready(): boolean {
    return this.o.login.connected
  }

  /** The models of the plan, as last asked. */
  get known(): readonly PlanModel[] {
    return this.list
  }

  /** The model that answers now. */
  get using(): PlanModel | undefined {
    return pickModel(this.list, this.o.model())
  }

  /** Another account: its models are asked again. */
  forget(): void {
    this.list = []
    this.refused.clear()
  }

  /** Asks OpenAI which models the plan has. */
  async models(signal?: AbortSignal): Promise<readonly PlanModel[]> {
    const response = await this.send('/models', undefined, signal, 15_000)
    this.list = readModels(await response.json().catch(() => undefined))
    return this.list
  }

  async ask(job: RemoteJob, ask: ChatAsk): Promise<ChatAnswer> {
    if (!this.list.length) await this.models(ask.signal)
    const model = this.using
    if (!model) throw new RemoteError('key', 'This ChatGPT plan has no models for Kryakl.', undefined, NAME)
    const without = this.refused.get(model.id) ?? new Set<string>()
    this.refused.set(model.id, without)
    // A field the model does not know is left out and the text asked again: reasoning, then the forced JSON.
    for (;;) {
      try {
        return await this.once(model.id, ask, without)
      } catch (error) {
        const field = error instanceof Unsupported ? error.field : undefined
        if (!field || without.has(field)) throw error instanceof Unsupported ? new RemoteError('server', error.message, undefined, NAME) : error
        without.add(field)
        this.o.say?.(`chatgpt: ${model.id} takes no ${field} (${job})`)
      }
    }
  }

  private async once(model: string, ask: ChatAsk, without: ReadonlySet<string>): Promise<ChatAnswer> {
    const instructions = ask.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n')
    const body = {
      model,
      store: false,
      stream: true,
      ...(instructions ? { instructions } : {}),
      input: ask.messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content })),
      // As little thinking as the model allows: the light families can do without, the others start at low.
      ...(without.has('reasoning') ? {} : { reasoning: { effort: LIGHT.some(family => family.test(model)) ? 'none' : 'low' } }),
      ...(ask.schema && !without.has('text') ? { text: { format: { type: 'json_schema', name: ask.schema.name, strict: true, schema: ask.schema.schema } } } : {}),
    }
    const response = await this.send('/responses', body, ask.signal, ask.timeoutMs ?? 30_000)
    let content = ''
    let end: 'completed' | 'cut' | undefined
    try {
      if (response.body)
        for await (const event of events(response.body)) {
          const tokens = event.response?.usage?.total_tokens
          if (event.type === 'response.completed' || event.type === 'response.incomplete') this.o.spend?.text(typeof tokens === 'number' ? tokens : 0)
          if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') content += event.delta
          else if (event.type === 'response.completed') end = 'completed'
          else if (event.type === 'response.incomplete' && event.response?.incomplete_details?.reason === 'max_output_tokens') end = 'cut'
          else if (event.type === 'response.failed' || event.type === 'error') throw this.fault(200, String(event.response?.error?.code ?? event.error?.code ?? event.code ?? ''), '')
        }
    } catch (error) {
      if (error instanceof RemoteError || error instanceof Unsupported) throw error
      if (ask.signal?.aborted) throw ask.signal.reason instanceof Error ? ask.signal.reason : error
      if (error instanceof DOMException && error.name === 'TimeoutError') throw new RemoteError('timeout', 'ChatGPT did not answer in time.', undefined, NAME)
      throw new RemoteError('offline', 'The connection to ChatGPT broke.', undefined, NAME)
    }
    // A stream that ends without saying so is an answer cut off.
    if (!end) throw new RemoteError('server', 'ChatGPT did not finish its answer.', undefined, NAME)
    if (!ask.schema) return { content, model, cut: end === 'cut' }
    const json = jsonIn(content)
    if (!json) throw new RemoteError('format', 'ChatGPT gave an answer in the wrong form.', undefined, NAME)
    return { content: json, model, cut: end === 'cut' }
  }

  /** One request with the plan's token, renewed once when OpenAI refuses it. */
  private async send(route: string, body: unknown, signal: AbortSignal | undefined, timeoutMs: number, again = true): Promise<Response> {
    const token = await this.o.login.token(!again)
    const late = AbortSignal.timeout(timeoutMs)
    let response: Response
    try {
      response = await this.request(`${BASE}${route}`, {
        ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, late]) : late,
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error
      if (late.aborted) throw new RemoteError('timeout', 'ChatGPT did not answer in time.', undefined, NAME)
      throw new RemoteError('offline', 'No connection to ChatGPT.', undefined, NAME)
    }
    if (response.ok) return response
    const data = (await response.json().catch(() => undefined)) as { error?: { code?: unknown; param?: unknown } } | undefined
    const code = typeof data?.error?.code === 'string' ? data.error.code : ''
    if (response.status === 401 && again) return this.send(route, body, signal, timeoutMs, false)
    throw this.fault(response.status, code, typeof data?.error?.param === 'string' ? data.error.param : '')
  }

  private fault(status: number, code: string, param: string): Error {
    this.o.say?.(`chatgpt: answered ${status}${code ? ` (${code}${param ? `, ${param}` : ''})` : ''}`)
    if (status === 429 || code === 'subscription_sharing_usage_limit_exceeded') return new RemoteError('limit', 'The ChatGPT plan has no room left for Kryakl just now.', 15 * 60, NAME)
    if (status === 400) return new Unsupported(param.split(/[.[]/)[0] ?? '')
    if (status === 401 || status === 403) return new RemoteError('key', 'ChatGPT did not let Kryakl use the plan.', undefined, NAME)
    return new RemoteError('server', `ChatGPT answered ${code || status}.`, undefined, NAME)
  }
}

/** A field of the request the model does not take. */
class Unsupported extends Error {
  constructor(readonly field: string) {
    super(`ChatGPT does not take ${field || 'the request'}.`)
  }
}
