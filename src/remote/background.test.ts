import { describe, expect, it } from 'vitest'
import { QUIET_DB, loudnessOf, ownSentences } from './background'
import { RATE } from './pieces'

/** Seconds of a tone at `db` dBFS (RMS), one stretch after another. */
function sound(...parts: [seconds: number, db: number][]): Int16Array {
  const out: number[] = []
  for (const [seconds, db] of parts) {
    const amp = 32768 * 10 ** (db / 20) * Math.SQRT2
    for (let i = 0; i < seconds * RATE; i++) out.push(Math.round(amp * Math.sin((2 * Math.PI * 220 * i) / RATE)))
  }
  return Int16Array.from(out)
}

describe('talk far behind the voice', () => {
  it('measures a sentence where it lies in the sound', () => {
    const pcm = sound([1, -20], [1, -40])
    expect(loudnessOf(pcm, 0, 1)).toBeCloseTo(-20, 0)
    expect(loudnessOf(pcm, 1, 2)).toBeCloseTo(-40, 0)
  })

  it('drops a radio in the next room after the person, keeps their own quieter end', () => {
    // The person at −22 dBFS, a softer last sentence at −30, then a radio at −46 (2026-12-17).
    const pcm = sound([3, -22], [2, -30], [2, -46])
    const said = [
      { start: 0, end: 3, text: 'Нам нужно обновить резюме' },
      { start: 3, end: 5, text: 'для LinkedIn.' },
      { start: 5, end: 7, text: 'Пугина. Ленки Дин.' },
    ]
    const own = ownSentences(pcm, said, -Infinity)
    expect(own.kept.map(s => s.text)).toEqual(['Нам нужно обновить резюме', 'для LinkedIn.'])
    expect(own.dropped).toBe(1)
    expect(own.voice).toBeCloseTo(-22, 0)
  })

  it('remembers the voice of the pieces before: a piece of background alone goes whole', () => {
    const pcm = sound([2, -45])
    const own = ownSentences(pcm, [{ start: 0, end: 2, text: 'Пугина.' }], -22)
    expect(own.kept).toEqual([])
    expect(own.voice).toBe(-22)
  })

  it('keeps everything within the margin, and a phrase with no sentences', () => {
    const pcm = sound([2, -20], [2, -20 - QUIET_DB + 2])
    expect(ownSentences(pcm, [{ start: 0, end: 2, text: 'a' }, { start: 2, end: 4, text: 'b' }], -Infinity).dropped).toBe(0)
    expect(ownSentences(pcm, [], -Infinity)).toEqual({ kept: [], dropped: 0, voice: -Infinity, under: [] })
  })

  it('keeps a quiet sentence in the middle: a thought said lower, with the voice after it', () => {
    const pcm = sound([2, -20], [2, -45], [2, -21])
    const said = [{ start: 0, end: 2, text: 'a' }, { start: 2, end: 4, text: 'b' }, { start: 4, end: 6, text: 'c' }]
    const own = ownSentences(pcm, said, -Infinity)
    expect(own.dropped).toBe(0)
    expect(own.under).toEqual([0, 25, 1])
  })
})
