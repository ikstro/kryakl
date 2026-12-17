// While a phrase is dictated, the sound of other programs is lowered, muted, or
// their players paused (the owner, 2026-11-29: a noisy room, a player playing),
// and given back at the key. This is the part with no Windows in it, tested:
// what is touched, how a volume moves and comes back, and what the journal keeps
// should Kryakl stop before giving it back. Windows remembers each program's
// volume, so a player lowered and never given back would stay quiet for good.
// audio-worker.ts runs it over winaudio.ts's mixer.

export const OTHERS_MODES = ['keep', 'lower', 'mute', 'pause'] as const
export type OthersMode = (typeof OTHERS_MODES)[number]
export type QuietMode = Exclude<OthersMode, 'keep'>

/** Lowered: a fifth of its own volume, as Windows' own "reduce by 80 %" while a call goes on. */
export const LOWER_TO = 0.2
export const FADE_DOWN_MS = 150
export const FADE_UP_MS = 500
export const STEP_MS = 25
/** How often new sounds are looked for while it is quiet (a program that starts playing mid-phrase). */
export const RESCAN_MS = 1000
/** A volume this close to the one Kryakl set is still Kryakl's: the person did not move it. */
export const SAME = 0.01
/** A program lowered and closed before it was given back is looked for this long. */
export const KEEP_DAYS = 30

/** An audio session as the mixer lists it: one program's sound on one output. */
export type SessionView = {
  /** This session's instance; it ends with its process. */
  id: string
  /** The program's on this output, the same after it starts again: Windows keeps its volume under it. */
  key: string
  /** Its program's full path in lower case; empty when Windows does not say (the system's sounds). */
  exe: string
  /** Its package's family name in lower case, for a program from the Store; else empty. */
  family: string
  volume: number
  muted: boolean
  /** Sound is going through it now; a player paused or a program between sounds is still listed, silent. */
  playing: boolean
}

/** Windows' sound, as the quieter needs it (winaudio.ts; a fake in the tests). */
export interface Mixer {
  /** The sessions of programs running now, on every output, playing or silent. */
  list(): SessionView[]
  /** A session's volume now; undefined when it is gone. */
  get(id: string): number | undefined
  set(id: string, level: number): boolean
  /** The programs holding the microphone right now (a call), as `exe` or `family` name them. */
  micUsers(): Set<string>
  /** The players of Windows' media panel playing now, by an id the mixer holds until `drop`. */
  playing(): Promise<string[]>
  pause(id: string): Promise<boolean>
  /** Plays again only a player still paused (not one the person started or stopped meanwhile). */
  resume(id: string): Promise<boolean>
  drop(id: string): void
}

/** What the journal keeps of a program lowered: enough to give it back after a crash. */
export type Kept = { key: string; before: number; target: number; at: number }

type Fade = { from: number; to: number; began: number; ms: number }
type Entry = { key: string; before: number; target: number; last: number; fade?: Fade }

/** A soft start and a soft end. */
export function eased(from: number, to: number, progress: number): number {
  const p = Math.min(1, Math.max(0, progress))
  return from + (to - from) * p * p * (3 - 2 * p)
}

/** The volume a mode leaves a program at. */
export const targetOf = (mode: QuietMode, before: number): number => (mode === 'mute' ? 0 : before * LOWER_TO)

/** Whether a volume read now is the one Kryakl last set. */
export const stillOurs = (now: number, set: number): boolean => Math.abs(now - set) <= SAME

/** Whether a volume read after a restart may be Kryakl's, the fade cut short anywhere between. */
export const maybeOurs = (now: number, kept: Pick<Kept, 'before' | 'target'>): boolean =>
  now >= Math.min(kept.before, kept.target) - SAME && now <= Math.max(kept.before, kept.target) + SAME && !stillOurs(now, kept.before)

/** A key of the microphone's consent store as the program it names: 'C:#Program Files#…#app.exe' → 'c:\program files\…\app.exe'; a package's family as it is. */
export const micUserOf = (name: string): string => name.replace(/#/g, '\\').toLowerCase()

/** Whether a program of the consent store holds the microphone now: it began and has not stopped. */
export const holdsMicrophone = (start: number | bigint, stop: number | bigint): boolean => Number(start) > 0 && Number(stop) === 0

/** The journal as written; anything else in it is dropped. */
export function parseKept(text: string): Kept[] {
  try {
    const data = JSON.parse(text) as { kept?: unknown }
    if (!Array.isArray(data.kept)) return []
    return data.kept.filter(
      (k): k is Kept =>
        !!k && typeof k.key === 'string' && !!k.key && [k.before, k.target, k.at].every(n => typeof n === 'number' && Number.isFinite(n)) && k.before >= 0 && k.before <= 1 && k.target >= 0 && k.target <= 1,
    )
  } catch {
    return []
  }
}

export type QuieterOptions = {
  /** Kryakl's own program, whose sound is never touched (its voice, its chimes). */
  self: string
  now: () => number
  /** The journal: what is lowered now and what is still to give back; empty, nothing is. */
  save: (kept: Kept[]) => void
  log: (text: string) => void
}

export class Quieter {
  private entries = new Map<string, Entry>()
  /** Programs lowered and gone before they were given back (or found in the journal): given back when they come again. */
  private left: Kept[] = []
  private paused: string[] = []
  private mode: QuietMode = 'lower'
  private on = false
  private users = new Set<string>()
  private self: string

  constructor(
    private readonly mixer: Mixer,
    private readonly o: QuieterOptions,
  ) {
    this.self = o.self.toLowerCase()
  }

  /** Whether it is quiet now (a phrase is being recorded). */
  get quiet(): boolean {
    return this.on
  }

  /** Whether a volume is still moving: the worker's clock runs `tick` meanwhile. */
  get moving(): boolean {
    return [...this.entries.values()].some(e => e.fade)
  }

  /** The journal left by a Kryakl that stopped before giving the sound back; what plays now is put right at once. */
  adopt(kept: Kept[]): void {
    const now = this.o.now()
    this.left = kept.filter(k => now - k.at < KEEP_DAYS * 86_400_000)
    const back = this.giveBackLeft()
    if (back) this.o.log(`audio: gave back the sound of ${back} program(s) left lowered by an earlier run`)
    this.save()
  }

  /** The phrase starts: what plays now goes down (and, `pause`, the players are paused). */
  async begin(mode: QuietMode): Promise<void> {
    if (this.on) return
    this.on = true
    this.mode = mode
    this.giveBackLeft()
    this.users = this.mixer.micUsers()
    // A phrase right after the last one: what is still coming back goes down again from where it is.
    for (const e of this.entries.values()) this.fadeTo(e, e.target, FADE_DOWN_MS)
    const { lowered, calls } = this.lowerNew()
    this.save()
    let paused = 0
    if (mode === 'pause') {
      for (const id of await this.mixer.playing()) {
        if (!this.on) {
          this.mixer.drop(id)
          continue
        }
        const done = await this.mixer.pause(id)
        if (done && this.on) {
          this.paused.push(id)
          paused++
        } else {
          // Given back while it was being paused: it plays on at once.
          if (done) await this.mixer.resume(id)
          this.mixer.drop(id)
        }
      }
    }
    this.o.log(`audio: ${mode}, ${lowered} program(s) lowered${mode === 'pause' ? `, ${paused} player(s) paused` : ''}${calls ? `, ${calls} left alone (in a call)` : ''}`)
  }

  /** While it is quiet: a program that started playing goes down too. */
  rescan(): void {
    if (!this.on) return
    if (this.lowerNew().lowered) this.save()
  }

  /** The phrase is over: the sound comes back, unless the person set it themselves meanwhile; `now`, at once (Kryakl quits). */
  async end(now = false): Promise<void> {
    if (!this.on && !this.entries.size && !this.paused.length) return
    this.on = false
    let back = 0
    let byHand = 0
    let gone = 0
    for (const [id, e] of this.entries) {
      const level = this.mixer.get(id)
      if (level === undefined) {
        // Its program closed lowered: Windows keeps that volume for it, so it is given back when it comes again.
        this.left.push({ key: e.key, before: e.before, target: e.target, at: this.o.now() })
        this.entries.delete(id)
        gone++
      } else if (!stillOurs(level, e.last)) {
        this.entries.delete(id)
        byHand++
      } else if (now) {
        this.mixer.set(id, e.before)
        this.entries.delete(id)
        back++
      } else {
        this.fadeTo(e, e.before, FADE_UP_MS)
        back++
      }
    }
    const players = this.paused.splice(0)
    let resumed = 0
    for (const id of players) {
      if (await this.mixer.resume(id)) resumed++
      this.mixer.drop(id)
    }
    this.save()
    this.o.log(`audio: back, ${back} program(s)${players.length ? `, ${resumed} of ${players.length} player(s) playing again` : ''}${byHand ? `, ${byHand} set by hand meanwhile, left as they are` : ''}${gone ? `, ${gone} closed meanwhile` : ''}`)
  }

  /** One step of every fade; false once nothing moves. */
  tick(): boolean {
    const now = this.o.now()
    let finished = false
    for (const [id, e] of this.entries) {
      if (!e.fade) continue
      const progress = e.fade.ms > 0 ? (now - e.fade.began) / e.fade.ms : 1
      const level = eased(e.fade.from, e.fade.to, progress)
      if (!this.mixer.set(id, level)) {
        // Gone mid-fade: nothing to give back to.
        this.entries.delete(id)
        finished = true
        continue
      }
      e.last = level
      if (progress >= 1) {
        e.fade = undefined
        // Given back whole: Kryakl is done with it.
        if (!this.on) {
          this.entries.delete(id)
          finished = true
        }
      }
    }
    if (finished) this.save()
    return this.moving
  }

  private fadeTo(e: Entry, to: number, ms: number): void {
    e.fade = { from: e.last, to, began: this.o.now(), ms }
  }

  /** Lowers the programs playing that are not lowered yet; how many, and how many were left alone for a call. */
  private lowerNew(): { lowered: number; calls: number } {
    let lowered = 0
    let calls = 0
    for (const s of this.mixer.list()) {
      if (this.entries.has(s.id) || (s.exe && s.exe === this.self)) continue
      // Silent: nothing to lower, nothing to give back (one that starts playing is found by the next look).
      if (!s.playing || s.muted || s.volume <= SAME) continue
      if ((s.exe && this.users.has(s.exe)) || (s.family && this.users.has(s.family))) {
        calls++
        continue
      }
      const e: Entry = { key: s.key, before: s.volume, target: targetOf(this.mode, s.volume), last: s.volume }
      this.fadeTo(e, e.target, FADE_DOWN_MS)
      this.entries.set(s.id, e)
      lowered++
    }
    return { lowered, calls }
  }

  /** Programs of `left` playing again at the volume Kryakl gave them: set back; how many. */
  private giveBackLeft(): number {
    if (!this.left.length) return 0
    const sessions = this.mixer.list()
    let back = 0
    this.left = this.left.filter(k => {
      const found = sessions.filter(s => s.key === k.key && !this.entries.has(s.id))
      if (!found.length) return true
      for (const s of found) {
        if (maybeOurs(s.volume, k) && this.mixer.set(s.id, k.before)) back++
      }
      return false
    })
    return back
  }

  private save(): void {
    const now = this.o.now()
    const kept = [...[...this.entries.values()].map(e => ({ key: e.key, before: e.before, target: e.target, at: now })), ...this.left]
    this.o.save(kept)
  }
}
