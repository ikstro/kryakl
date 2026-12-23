// What Kryakl used of the person's own subscriptions, counted here (2026-12-23, the owner could not
// see what Gemini and ChatGPT spend): a day at a time, dictation and texts apart, with the dollars by
// Google's price list for Gemini. Google's own page is hours late and counts other programs too;
// OpenAI tells programs nothing of how much of a plan is left. Only answered requests are counted, as
// only those are paid for. And two things Google's refusals told: `empty`, the money paid in is at zero
// (the credit stops with it), and `free`, the key is a free project's, where Google learns from what is
// sent. gemini.json and chatgpt.json beside the settings; numbers only.

import * as fs from 'node:fs'
import * as path from 'node:path'

const SAVE_MS = 2000
/** Days kept: this month and the last one. */
const DAYS_MOST = 62

export type Tally = { usd: number; speech: { requests: number; seconds: number }; texts: { requests: number; tokens: number } }
export type SpendView = { today: Tally; month: Tally }

export const noTally = (): Tally => ({ usd: 0, speech: { requests: 0, seconds: 0 }, texts: { requests: 0, tokens: 0 } })

const positive = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

function sum(a: Tally, b: Tally): Tally {
  return {
    usd: a.usd + b.usd,
    speech: { requests: a.speech.requests + b.speech.requests, seconds: a.speech.seconds + b.speech.seconds },
    texts: { requests: a.texts.requests + b.texts.requests, tokens: a.texts.tokens + b.texts.tokens },
  }
}

/** A day as the file holds it, whatever is wrong in it read as zero. */
function readTally(raw: unknown): Tally {
  const d = (raw && typeof raw === 'object' ? raw : {}) as { usd?: unknown; speech?: Record<string, unknown>; texts?: Record<string, unknown> }
  return {
    usd: positive(d.usd),
    speech: { requests: positive(d.speech?.requests), seconds: positive(d.speech?.seconds) },
    texts: { requests: positive(d.texts?.requests), tokens: positive(d.texts?.tokens) },
  }
}

export class Spend {
  /** By the person's own day, "2026-12-23". */
  private days = new Map<string, Tally>()
  private isEmpty = false
  private isFree = false
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly file?: string,
    private readonly now: () => number = Date.now,
    /** Something was counted: the pages are drawn anew. */
    private readonly changed?: () => void,
  ) {
    if (!file) return
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
      for (const [day, tally] of Object.entries((raw.days ?? {}) as Record<string, unknown>)) if (/^\d{4}-\d\d-\d\d$/.test(day)) this.days.set(day, readTally(tally))
      // The first count (0.20.19) held a month's dollars alone: kept as a day zero, in the month and in no day.
      if (!raw.days && typeof raw.month === 'string' && positive(raw.usd)) this.days.set(`${raw.month}-00`, { ...noTally(), usd: positive(raw.usd) })
      this.isEmpty = raw.empty === true
      this.isFree = raw.free === true
    } catch {
      // Nothing spent yet, or a file that cannot be read: counted from now.
    }
  }

  /** A dictated piece of `seconds`, answered. */
  speech(seconds: number, usd = 0): void {
    this.add({ usd, speech: { requests: 1, seconds }, texts: { requests: 0, tokens: 0 } })
  }

  /** A text answered: the tokens in and out, as the service said. */
  text(tokens: number, usd = 0): void {
    this.add({ usd, speech: { requests: 0, seconds: 0 }, texts: { requests: 1, tokens } })
  }

  view(): SpendView {
    const day = this.day()
    let month = noTally()
    for (const [at, tally] of this.days) if (at.startsWith(day.slice(0, 8))) month = sum(month, tally)
    return { today: this.days.get(day) ?? noTally(), month }
  }

  /** Dollars this month. */
  get usd(): number {
    return this.view().month.usd
  }

  get empty(): boolean {
    return this.isEmpty
  }
  set empty(value: boolean) {
    if (value === this.isEmpty) return
    this.isEmpty = value
    this.saveSoon()
  }

  get free(): boolean {
    return this.isFree
  }
  set free(value: boolean) {
    if (value === this.isFree) return
    this.isFree = value
    this.saveSoon()
  }

  /** Another key: what the last one's refusals told is not true of it. */
  forgetKey(): void {
    this.empty = false
    this.free = false
  }

  flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.file) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, `${JSON.stringify({ days: Object.fromEntries(this.days), empty: this.isEmpty, free: this.isFree })}\n`, 'utf8')
    } catch {
      // A count alone: the next change writes it again.
    }
  }

  private add(tally: Tally): void {
    const day = this.day()
    this.days.set(day, sum(this.days.get(day) ?? noTally(), tally))
    this.days = new Map([...this.days].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-DAYS_MOST))
    this.saveSoon()
    this.changed?.()
  }

  private day(): string {
    const d = new Date(this.now())
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  private saveSoon(): void {
    if (!this.file || this.timer) return
    this.timer = setTimeout(() => this.flush(), SAVE_MS)
    this.timer.unref?.()
  }
}
