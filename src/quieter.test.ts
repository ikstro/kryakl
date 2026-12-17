import { describe, expect, it } from 'vitest'

import {
  FADE_DOWN_MS,
  FADE_UP_MS,
  KEEP_DAYS,
  LOWER_TO,
  Quieter,
  eased,
  holdsMicrophone,
  maybeOurs,
  micUserOf,
  parseKept,
  type Kept,
  type Mixer,
  type SessionView,
} from './quieter'

const SELF = 'C:\\Program Files\\Kryakl\\Kryakl.exe'

/** Windows' sound, pretended: sessions by id, players by id, a clock. */
class FakeMixer implements Mixer {
  sessions = new Map<string, SessionView>()
  players = new Map<string, 'playing' | 'paused' | 'stopped'>()
  users = new Set<string>()
  dropped: string[] = []
  add(id: string, volume: number, more: Partial<SessionView> = {}): void {
    this.sessions.set(id, { id, key: `key-${id}`, exe: `c:\\apps\\${id}.exe`, family: '', volume, muted: false, playing: true, ...more })
  }
  list = () => [...this.sessions.values()].map(s => ({ ...s }))
  get = (id: string) => this.sessions.get(id)?.volume
  set = (id: string, level: number) => {
    const s = this.sessions.get(id)
    if (!s) return false
    s.volume = level
    return true
  }
  micUsers = () => this.users
  playing = async () => [...this.players].filter(([, state]) => state === 'playing').map(([id]) => id)
  pause = async (id: string) => (this.players.get(id) === 'playing' ? (this.players.set(id, 'paused'), true) : false)
  resume = async (id: string) => (this.players.get(id) === 'paused' ? (this.players.set(id, 'playing'), true) : false)
  drop = (id: string) => void this.dropped.push(id)
}

function setup(start = 1_000_000) {
  const mixer = new FakeMixer()
  const clock = { now: start }
  const saved: Kept[][] = []
  const logs: string[] = []
  const quieter = new Quieter(mixer, { self: SELF, now: () => clock.now, save: kept => saved.push(kept), log: text => logs.push(text) })
  /** Moves the clock and runs the fades as the worker's clock would. */
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 25) {
      clock.now += 25
      quieter.tick()
    }
  }
  return { mixer, clock, saved, logs, quieter, run }
}

describe('lowering other programs while a phrase is dictated', () => {
  it('lowers each program to a fifth of its own volume, softly, and gives it back', async () => {
    const { mixer, quieter, run } = setup()
    mixer.add('spotify', 0.8)
    mixer.add('chrome', 0.5)
    await quieter.begin('lower')
    run(FADE_DOWN_MS / 2)
    const half = mixer.get('spotify') ?? 0
    expect(half).toBeLessThan(0.8)
    expect(half).toBeGreaterThan(0.8 * LOWER_TO)
    run(FADE_DOWN_MS)
    expect(mixer.get('spotify')).toBeCloseTo(0.8 * LOWER_TO)
    expect(mixer.get('chrome')).toBeCloseTo(0.5 * LOWER_TO)
    await quieter.end()
    run(FADE_UP_MS + 50)
    expect(mixer.get('spotify')).toBeCloseTo(0.8)
    expect(mixer.get('chrome')).toBeCloseTo(0.5)
    expect(quieter.moving).toBe(false)
  })

  it('mutes to nothing in the mute mode', async () => {
    const { mixer, quieter, run } = setup()
    mixer.add('player', 0.6)
    await quieter.begin('mute')
    run(FADE_DOWN_MS + 25)
    expect(mixer.get('player')).toBe(0)
    await quieter.end()
    run(FADE_UP_MS + 25)
    expect(mixer.get('player')).toBeCloseTo(0.6)
  })

  it("never touches Kryakl's own sound, a call, or a program already silent", async () => {
    const { mixer, quieter, run, logs } = setup()
    mixer.add('kryakl', 0.9, { exe: SELF.toLowerCase() })
    mixer.add('zoom', 0.7)
    mixer.add('teams', 0.7, { exe: '', family: 'msteams_8wekyb3d8bbwe' })
    mixer.add('paused', 0.7, { playing: false })
    mixer.add('muted', 0.7, { muted: true })
    mixer.add('music', 0.7)
    mixer.users = new Set(['c:\\apps\\zoom.exe', 'msteams_8wekyb3d8bbwe'])
    await quieter.begin('lower')
    run(FADE_DOWN_MS + 25)
    expect(['kryakl', 'zoom', 'teams', 'paused', 'muted'].map(id => mixer.get(id))).toEqual([0.9, 0.7, 0.7, 0.7, 0.7])
    expect(mixer.get('music')).toBeCloseTo(0.7 * LOWER_TO)
    expect(logs.at(-1)).toMatch(/1 program\(s\) lowered, 2 left alone \(in a call\)/)
  })

  it('leaves a volume the person set during the phrase as they set it', async () => {
    const { mixer, quieter, run, logs } = setup()
    mixer.add('spotify', 0.8)
    await quieter.begin('lower')
    run(FADE_DOWN_MS + 25)
    mixer.set('spotify', 0.35)
    await quieter.end()
    run(FADE_UP_MS + 25)
    expect(mixer.get('spotify')).toBe(0.35)
    expect(logs.at(-1)).toMatch(/1 set by hand/)
  })

  it('lowers a program that starts playing in the middle of the phrase', async () => {
    const { mixer, quieter, run } = setup()
    await quieter.begin('lower')
    mixer.add('late', 1)
    quieter.rescan()
    run(FADE_DOWN_MS + 25)
    expect(mixer.get('late')).toBeCloseTo(LOWER_TO)
    await quieter.end()
    run(FADE_UP_MS + 25)
    expect(mixer.get('late')).toBeCloseTo(1)
  })

  it('a phrase right after the last one lowers again from where the sound is, its own volume kept', async () => {
    const { mixer, quieter, run } = setup()
    mixer.add('spotify', 0.8)
    await quieter.begin('lower')
    run(FADE_DOWN_MS + 25)
    await quieter.end()
    run(FADE_UP_MS / 2)
    await quieter.begin('lower')
    run(FADE_DOWN_MS + 25)
    expect(mixer.get('spotify')).toBeCloseTo(0.8 * LOWER_TO)
    await quieter.end()
    run(FADE_UP_MS + 25)
    expect(mixer.get('spotify')).toBeCloseTo(0.8)
  })

  it('gives everything back at once when Kryakl quits', async () => {
    const { mixer, quieter, run } = setup()
    mixer.add('spotify', 0.8)
    await quieter.begin('lower')
    run(FADE_DOWN_MS + 25)
    await quieter.end(true)
    expect(mixer.get('spotify')).toBe(0.8)
  })
})

describe('pausing the players', () => {
  it('pauses what plays in the media panel, lowers the rest, and plays again only what it paused', async () => {
    const { mixer, quieter, run } = setup()
    mixer.add('game', 0.9)
    mixer.players.set('spotify', 'playing')
    mixer.players.set('podcast', 'paused')
    await quieter.begin('pause')
    run(FADE_DOWN_MS + 25)
    expect(mixer.players.get('spotify')).toBe('paused')
    expect(mixer.get('game')).toBeCloseTo(0.9 * LOWER_TO)
    await quieter.end()
    expect(mixer.players.get('spotify')).toBe('playing')
    expect(mixer.players.get('podcast')).toBe('paused')
    expect(mixer.dropped).toContain('spotify')
  })

  it('a player the person stopped meanwhile is not started again', async () => {
    const { mixer, quieter } = setup()
    mixer.players.set('spotify', 'playing')
    await quieter.begin('pause')
    mixer.players.set('spotify', 'stopped')
    await quieter.end()
    expect(mixer.players.get('spotify')).toBe('stopped')
  })
})

describe('the journal, should Kryakl stop before giving the sound back', () => {
  it('keeps what is lowered while it is, and nothing once it is back', async () => {
    const { mixer, quieter, run, saved } = setup()
    mixer.add('spotify', 0.8)
    await quieter.begin('lower')
    expect(saved.at(-1)).toEqual([{ key: 'key-spotify', before: 0.8, target: 0.8 * LOWER_TO, at: expect.any(Number) }])
    await quieter.end()
    run(FADE_UP_MS + 25)
    expect(saved.at(-1)).toEqual([])
  })

  it('gives back after a restart a program still at the volume Kryakl set, even mid-fade, never one the person moved', () => {
    const { mixer, quieter, logs } = setup()
    mixer.add('spotify', 0.16)
    mixer.add('cut', 0.5)
    mixer.add('moved', 0.9)
    const kept: Kept[] = [
      { key: 'key-spotify', before: 0.8, target: 0.16, at: 999_000 },
      { key: 'key-cut', before: 0.8, target: 0.16, at: 999_000 },
      { key: 'key-moved', before: 0.8, target: 0.16, at: 999_000 },
    ]
    quieter.adopt(kept)
    expect([mixer.get('spotify'), mixer.get('cut'), mixer.get('moved')]).toEqual([0.8, 0.8, 0.9])
    expect(logs.at(-1)).toMatch(/2 program\(s\)/)
  })

  it('waits for a program closed while lowered, and gives it back when it plays again', async () => {
    const { mixer, quieter, run, clock, saved } = setup()
    mixer.add('spotify', 0.8)
    await quieter.begin('lower')
    run(FADE_DOWN_MS + 25)
    mixer.sessions.delete('spotify')
    await quieter.end()
    expect(saved.at(-1)?.map(k => k.key)).toEqual(['key-spotify'])
    // Opened again: Windows gives it the volume it had, Kryakl's.
    clock.now += 60_000
    mixer.add('spotify', 0.16)
    await quieter.begin('lower')
    expect(mixer.get('spotify')).toBe(0.8)
    run(FADE_DOWN_MS + 25)
    expect(mixer.get('spotify')).toBeCloseTo(0.16)
  })

  it('forgets after a month', () => {
    const { mixer, quieter, saved, clock } = setup()
    mixer.add('other', 0.5)
    quieter.adopt([{ key: 'key-gone', before: 0.8, target: 0.16, at: clock.now - (KEEP_DAYS + 1) * 86_400_000 }])
    expect(saved.at(-1)).toEqual([])
  })

  it('reads only what it wrote', () => {
    expect(parseKept('{"kept":[{"key":"a","before":0.8,"target":0.16,"at":1},{"key":"","before":1,"target":0,"at":1},{"key":"b","before":2,"target":0,"at":1}]}')).toEqual([{ key: 'a', before: 0.8, target: 0.16, at: 1 }])
    expect(parseKept('not json')).toEqual([])
  })
})

describe('the parts', () => {
  it('eases from one volume to another, stopping at its end', () => {
    expect(eased(1, 0, 0)).toBe(1)
    expect(eased(1, 0, 0.5)).toBeCloseTo(0.5)
    expect(eased(1, 0, 2)).toBe(0)
  })

  it('takes a volume between the two as possibly Kryakl’s, the volume before as not', () => {
    expect(maybeOurs(0.16, { before: 0.8, target: 0.16 })).toBe(true)
    expect(maybeOurs(0.5, { before: 0.8, target: 0.16 })).toBe(true)
    expect(maybeOurs(0.8, { before: 0.8, target: 0.16 })).toBe(false)
    expect(maybeOurs(0.9, { before: 0.8, target: 0.16 })).toBe(false)
  })

  it('reads the microphone’s consent store', () => {
    expect(micUserOf('C:#Program Files#Google#Chrome#Application#chrome.exe')).toBe('c:\\program files\\google\\chrome\\application\\chrome.exe')
    expect(micUserOf('MSTeams_8wekyb3d8bbwe')).toBe('msteams_8wekyb3d8bbwe')
    expect(holdsMicrophone(134369914786758451n, 0n)).toBe(true)
    expect(holdsMicrophone(134369914786758451n, 134369914947821833n)).toBe(false)
    expect(holdsMicrophone(0, 0)).toBe(false)
  })
})
