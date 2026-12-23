// Which service does a job, when the person has more than one (2026-12-23): Groq's free key
// (with Cloudflare behind it), their Google subscription (Gemini) and their ChatGPT plan. They
// are asked in one order, the next when one cannot: the subscriptions after Groq's free limit,
// or before Groq when the person says so (`first`). One that failed rests a while, so a phrase
// does not wait for it again; when all of them rest they are all tried once more. Speech goes
// to those that hear: a ChatGPT plan has no speech recognition.
//
// With no subscription turned on nothing here changes: Groq is asked as before.

import type { ChatAnswer, ChatAsk, Groq, Heard, RemoteChat, RemoteJob, TranscribeAsk } from './groq'
import { CHAT_MODELS, GROQ_SPEECH, isRemoteError, type RemoteError } from './groq'

/** A service that answers texts, and one that hears. */
export type Texts = { readonly name: string; ask(job: RemoteJob, ask: ChatAsk): Promise<ChatAnswer> }
export type Ears = { readonly name: string; transcribe(ask: TranscribeAsk): Promise<Heard> }

export type CloudsOptions = {
  groq: Pick<Groq, 'ask' | 'transcribe' | 'ownWait' | 'speechWait' | 'speechBy'>
  /** Groq does these jobs now: its key saved and the part turned on. */
  groqTexts: () => boolean
  groqSpeech: () => boolean
  /** The subscriptions turned on, in the person's order. */
  texts: () => readonly Texts[]
  ears: () => readonly Ears[]
  /** Cloudflare's free account, the last for texts, when it has room. */
  last: () => Texts | undefined
  /** The subscriptions before Groq. */
  first: () => boolean
  now?: () => number
}

/** How long a service rests after each fault (s), unless it said itself; a wrong form is that one answer's. */
const REST: Readonly<Partial<Record<RemoteError['fault'], number>>> = { key: 600, nokey: 600, limit: 60, offline: 20, timeout: 60, server: 60 }
/** Groq waits out a shorter limit itself (groq.ts SHORT_WAIT_S). */
const GROQ_WAIT_MS = 12_000

type Turn<T> = { name: string; rests: number; run: () => Promise<T> }

export class Clouds implements RemoteChat {
  private readonly now: () => number
  private readonly resting = new Map<string, { until: number; fault: RemoteError['fault'] }>()
  private readonly times = new Map<string, number[]>()

  constructor(private readonly o: CloudsOptions) {
    this.now = o.now ?? Date.now
  }

  async ask(job: RemoteJob, ask: ChatAsk): Promise<ChatAnswer> {
    const subs = this.o.texts()
    if (!subs.length) return this.o.groq.ask(job, ask)
    return this.through('texts', this.textTurns(job, subs, ask), ask.signal)
  }

  async transcribe(ask: TranscribeAsk): Promise<Heard> {
    const subs = this.o.ears()
    if (!subs.length) return this.o.groq.transcribe(ask)
    return this.through('speech', this.speechTurns(subs, ask), ask.signal)
  }

  /** Who would answer a text now, as the card and the talk name it. */
  textBy(job: RemoteJob): string {
    const subs = this.o.texts()
    return subs.length ? firstFree(this.textTurns(job, subs)).name : 'Groq'
  }

  /** Who would hear a phrase now. */
  speechBy(): string {
    const subs = this.o.ears()
    return subs.length ? firstFree(this.speechTurns(subs)).name : this.o.groq.speechBy([GROQ_SPEECH.dictation])
  }

  /** How long (ms) until any of them hears a phrase; 0 when one does now. */
  speechWait(): number {
    const subs = this.o.ears()
    if (!subs.length) return this.o.groq.speechWait([GROQ_SPEECH.dictation])
    return Math.min(...this.speechTurns(subs).map(t => t.rests))
  }

  /** Until when `name` is out of its limit for texts, for the pages; undefined when it is not. */
  outUntil(name: string): number | undefined {
    const rest = this.resting.get(`texts:${name}`)
    return rest?.fault === 'limit' && rest.until > this.now() ? rest.until : undefined
  }

  /** The usual seconds a service takes here ("texts:ChatGPT"), once it answered three times since Kryakl started. */
  usual(id: string): number | undefined {
    const times = this.times.get(id) ?? []
    return times.length < 3 ? undefined : [...times].sort((a, b) => a - b)[times.length >> 1]! / 1000
  }

  /** A key saved anew, a sign-in: what the service refused before says nothing of it now. */
  wake(name: string): void {
    this.resting.delete(`texts:${name}`)
    this.resting.delete(`speech:${name}`)
  }

  private textTurns(job: RemoteJob, subs: readonly Texts[], ask?: ChatAsk): Turn<ChatAnswer>[] {
    const turn = (s: Texts): Turn<ChatAnswer> => ({ name: s.name, rests: this.restOf(`texts:${s.name}`), run: () => s.ask(job, ask!) })
    const groq = this.o.groqTexts() ? [{ name: 'Groq', rests: this.groqRest('texts', CHAT_MODELS[job]), run: () => this.o.groq.ask(job, ask!) }] : []
    const last = this.o.last()
    return [...(this.o.first() ? [...subs.map(turn), ...groq] : [...groq, ...subs.map(turn)]), ...(last ? [turn(last)] : [])]
  }

  private speechTurns(subs: readonly Ears[], ask?: TranscribeAsk): Turn<Heard>[] {
    const own = subs.map((s): Turn<Heard> => ({ name: s.name, rests: this.restOf(`speech:${s.name}`), run: () => s.transcribe(ask!) }))
    const groq = this.o.groqSpeech() ? [{ name: 'Groq', rests: this.groqRest('speech', [GROQ_SPEECH.dictation]), run: () => this.o.groq.transcribe(ask!) }] : []
    return this.o.first() ? [...own, ...groq] : [...groq, ...own]
  }

  private groqRest(kind: string, models: readonly string[]): number {
    const limit = this.o.groq.ownWait(models)
    return Math.max(limit > GROQ_WAIT_MS ? limit : 0, this.restOf(`${kind}:Groq`))
  }

  private restOf(id: string): number {
    return Math.max(0, (this.resting.get(id)?.until ?? 0) - this.now())
  }

  private async through<T>(kind: string, turns: Turn<T>[], signal: AbortSignal | undefined): Promise<T> {
    const free = turns.filter(t => !t.rests)
    let last: unknown
    for (const turn of free.length ? free : turns) {
      const began = this.now()
      try {
        const answer = await turn.run()
        this.resting.delete(`${kind}:${turn.name}`)
        const id = `${kind}:${turn.name}`
        this.times.set(id, [...(this.times.get(id) ?? []), this.now() - began].slice(-9))
        return answer
      } catch (error) {
        // The person's own stop, or a fault of Kryakl's: nobody else is asked.
        if (signal?.aborted || !isRemoteError(error)) throw error
        const rest = error.fault === 'limit' ? (error.retryAfter ?? REST.limit!) : (REST[error.fault] ?? 0)
        if (rest > 0) this.resting.set(`${kind}:${turn.name}`, { until: this.now() + rest * 1000, fault: error.fault })
        last = error
      }
    }
    throw last
  }
}

const firstFree = <T>(turns: Turn<T>[]): Turn<T> => turns.find(t => !t.rests) ?? turns[0]!
