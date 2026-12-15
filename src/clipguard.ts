// Kryakl borrows the clipboard: to copy a selection, to paste a translation,
// a converted word or a dictated phrase, and the screen snip lands there.
// The guard keeps what the person had there and puts it back after, so
// nothing of Kryakl's is left: one snapshot for a run of actions close
// together (a second press of the fix key would otherwise keep Kryakl's own
// text as "what was there"); put back only while the clipboard still holds
// Kryakl's doing (a copy the person made meanwhile stays); not written at
// all when nothing changed; tried again while another program holds it. A
// pasted text is only promised (winclipboard.ts): Windows asks Kryakl for it
// when a program reads it (`read` decides who gets it), and what the person
// had goes back once the paste's program has it, not after a guessed moment
// (a slow program would paste the old content).

export type ClipboardBackend<S> = {
  /** Windows' number of the clipboard's latest change. */
  sequence(): number
  snapshot(): S
  restore(saved: S): void
  /** `paste`: promised, handed over when a program reads it, if the guard says so (`read`). */
  writeText(text: string, paste: boolean): void
}

/** Changes of Kryakl's own this many back are still known as its own. */
const REMEMBERED = 32
/** Waits between tries while another program holds the clipboard. */
const RETRY_MS = [30, 60, 120, 240, 480]
/** A program that has read the pasted text finishes its paste within this. */
export const AFTER_READ_MS = 150
/** No read seen (another clipboard program read it first, or the paste went nowhere): back after this at most. */
export const READ_WAIT_MS = 2500
/**
 * A JetBrains IDE (Android Studio, IntelliJ IDEA, PyCharm…) reads the clipboard for itself as it changes
 * (Android Studio sends it to the emulator or the phone), so its first read is often not the paste, and
 * the paste itself comes later on its busy interface thread: back this long after that first read
 * (2026-12-11: Android Studio's chat pasted every second phrase, the person's old clipboard back too soon).
 */
export const SLOW_READ_MS = 2000
/** JetBrains' IDEs, by their .exe (in lower case): Java programs whose paste waits on a busy interface thread. */
const JETBRAINS = /^(studio|idea|pycharm|webstorm|phpstorm|rider|clion|goland|rubymine|datagrip|dataspell|rustrover|aqua|writerside|appcode|fleet)(64)?\.exe$/
/** How long after the paste's program reads the text the person's clipboard may go back. */
export function afterReadFor(exe: string): number {
  return JETBRAINS.test(exe) || exe === 'java.exe' || exe === 'javaw.exe' ? SLOW_READ_MS : AFTER_READ_MS
}

export class ClipboardGuard<S> {
  private saved: { content: S; sequence: number } | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private ours: number[] = []
  /** The text written to paste: whether Ctrl+V was pressed for it, whether the paste's program has read it since, and the processes that asked before. */
  private paste: { pressed: boolean; read: boolean; watchers: Set<number>; afterRead: number } | undefined
  /** The putting back waits for that read. */
  private awaitingRead = false
  /** Waiting for the paste's program to read the text (`whenRead`). */
  private readWaiters: (() => void)[] = []

  constructor(
    private readonly backend: ClipboardBackend<S>,
    private readonly wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
  ) {}

  /** Before Kryakl changes the clipboard: what is there is kept, unless an earlier action's keeping is still waiting to go back. */
  hold(): void {
    this.cancelTimer()
    if (!this.saved) this.saved = { content: this.backend.snapshot(), sequence: this.backend.sequence() }
  }

  /**
   * `hold`, tried again while another program has the clipboard open; when it stays held, false and
   * nothing kept: the action goes on all the same (a phrase never lost for the person's old clipboard).
   */
  async holdTried(): Promise<boolean> {
    try {
      await this.tried(() => this.hold())
      return true
    } catch {
      this.cancelTimer()
      return false
    }
  }

  /** Whether a run of Kryakl's actions has the clipboard. */
  get holding(): boolean {
    return this.saved !== undefined
  }

  /** Puts a text there; `paste`: for pasting, which Kryakl then presses (`pasted`). */
  async write(text: string, paste = false): Promise<void> {
    // Known before writing: a program may ask for the text while Windows is still announcing it.
    this.paste = paste ? { pressed: false, read: false, watchers: new Set(), afterRead: AFTER_READ_MS } : undefined
    await this.tried(() => this.backend.writeText(text, paste))
    this.claim()
  }

  /** The person's own copy, made by Kryakl (a screenshot): it stays, and nothing kept earlier goes back over it. */
  async own(write: () => void): Promise<void> {
    this.drop()
    this.paste = undefined
    await this.tried(write)
    this.claim()
  }

  /** Ctrl+V was pressed for the text written: the next read of it by the program in front is the paste; `afterRead`, how long it may take to finish it (`afterReadFor`). */
  pasted(afterRead = AFTER_READ_MS): void {
    if (!this.paste) return
    this.paste.pressed = true
    this.paste.afterRead = afterRead
  }

  /**
   * A program asks for the text written to paste (process `reader`, when its
   * window is known; `front`, the process in front); whether it gets it. Before
   * Ctrl+V nobody is pasting: the reader is a program watching the clipboard
   * that ignores Windows' mark asking it not to (Viber reads every change within
   * a millisecond), and it gets nothing, so the text stays promised for the
   * paste. After Ctrl+V the paste's program gets it, and what the person had
   * goes back a moment later; such a watcher still gets nothing, unless it is
   * the program in front (a translation pasted into Viber). Another program
   * that asks after Ctrl+V (an Android emulator taking the host's clipboard)
   * gets the text, but its read is not the paste: the putting back waits on.
   */
  read(reader?: number, front?: number): boolean {
    const p = this.paste
    // A text promised outside a paste is given to anyone.
    if (!p) return true
    if (!p.pressed) {
      if (reader !== undefined) p.watchers.add(reader)
      return false
    }
    const other = reader !== undefined && front !== undefined && reader !== front
    if (other && p.watchers.has(reader)) return false
    // Handed over now, Windows asks no more: the paste's own read is not seen, so the longest wait stands.
    if (other) return true
    if (!p.read) {
      p.read = true
      if (this.awaitingRead && this.timer) this.schedule(p.afterRead)
      for (const waiter of this.readWaiters.splice(0)) waiter()
    }
    return true
  }

  /**
   * Resolves once the paste's program has read the text written to paste
   * (true), or after `maxMs` (false); at once when nothing is waiting to be
   * pasted. What comes after a paste waits for it: a program that pastes late
   * (VS Code's chat) took the arrows selecting the text again first (2026-11-12).
   */
  whenRead(maxMs: number): Promise<boolean> {
    const p = this.paste
    if (!p?.pressed || p.read) return Promise.resolve(!!p?.read)
    return new Promise(resolve => {
      const waiter = () => {
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        this.readWaiters = this.readWaiters.filter(w => w !== waiter)
        resolve(false)
      }, maxMs)
      this.readWaiters.push(waiter)
    })
  }

  /** The clipboard as it is now is Kryakl's doing: a copy it pressed in another program. */
  claim(): void {
    this.ours.push(this.backend.sequence())
    if (this.ours.length > REMEMBERED) this.ours.shift()
  }

  /** Whether the clipboard's latest change is Kryakl's: its writing, a copy it pressed, or its putting back. */
  isOurs(): boolean {
    return this.ours.includes(this.backend.sequence())
  }

  /**
   * What the person had goes back in `ms`; without it, a moment after the
   * pasted text is read (READ_WAIT_MS at most), at once when nothing was
   * written to paste. Unless another action holds it again first.
   */
  release(ms?: number): void {
    const p = this.paste
    this.schedule(ms ?? (!p ? 0 : p.read ? p.afterRead : Math.max(READ_WAIT_MS, p.afterRead)))
    this.awaitingRead = ms === undefined && p !== undefined && !p.read
  }

  private schedule(ms: number): void {
    this.cancelTimer()
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.putBack().catch(error => console.warn('Kryakl: could not put the clipboard back', error))
    }, ms)
  }

  /** Forgets what was kept: the clipboard stays as it is. */
  drop(): void {
    this.cancelTimer()
    this.saved = undefined
  }

  /** Puts back what the person had, if the clipboard still holds Kryakl's doing. */
  async putBack(): Promise<void> {
    const saved = this.take()
    if (saved) await this.tried(() => this.backend.restore(saved))
    if (saved) this.claim()
  }

  /** On quitting: what waits to go back goes back now, once. */
  flush(): void {
    const saved = this.take()
    if (!saved) return
    try {
      this.backend.restore(saved)
    } catch (error) {
      console.warn('Kryakl: could not put the clipboard back on quitting', error)
    }
  }

  /** The kept content, when it should go back: not when nothing changed, nor when the latest change is not Kryakl's. */
  private take(): S | undefined {
    this.cancelTimer()
    const saved = this.saved
    this.saved = undefined
    this.paste = undefined
    if (!saved) return undefined
    const now = this.backend.sequence()
    if (now === saved.sequence || !this.ours.includes(now)) return undefined
    return saved.content
  }

  private async tried(work: () => void): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        return work()
      } catch (error) {
        const pause = RETRY_MS[attempt]
        if (pause === undefined) throw error
        await this.wait(pause)
      }
    }
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.awaitingRead = false
  }
}
