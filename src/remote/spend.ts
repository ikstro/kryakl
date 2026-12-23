// What Kryakl spent of the person's Gemini credit this month, in dollars, counted here by
// Google's price list: Google's own page is hours late and counts other programs too. And two
// things its refusals told: `empty`, the money paid in is at zero (the credit stops with it),
// and `free`, the key is a free project's, where Google learns from what is sent. gemini.json
// beside the settings; numbers only.

import * as fs from 'node:fs'
import * as path from 'node:path'

const SAVE_MS = 2000

export class Spend {
  private month = ''
  private sum = 0
  private isEmpty = false
  private isFree = false
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly file?: string,
    private readonly now: () => number = Date.now,
  ) {
    if (!file) return
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
      if (typeof raw.month === 'string') this.month = raw.month
      if (typeof raw.usd === 'number' && Number.isFinite(raw.usd) && raw.usd >= 0) this.sum = raw.usd
      this.isEmpty = raw.empty === true
      this.isFree = raw.free === true
    } catch {
      // Nothing spent yet, or a file that cannot be read: counted from now.
    }
  }

  add(usd: number): void {
    this.sum = this.usd + usd
    this.month = this.thisMonth()
    this.saveSoon()
  }

  /** Dollars this month. */
  get usd(): number {
    return this.month === this.thisMonth() ? this.sum : 0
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
      fs.writeFileSync(this.file, `${JSON.stringify({ month: this.month, usd: this.sum, empty: this.isEmpty, free: this.isFree })}\n`, 'utf8')
    } catch {
      // A count alone: the next change writes it again.
    }
  }

  private thisMonth(): string {
    const d = new Date(this.now())
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  }

  private saveSoon(): void {
    if (!this.file || this.timer) return
    this.timer = setTimeout(() => this.flush(), SAVE_MS)
    this.timer.unref?.()
  }
}
