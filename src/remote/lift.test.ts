import { describe, expect, it } from 'vitest'
import { lift } from './lift'

const tone = (peak: number) => Int16Array.from({ length: 16000 }, (_, i) => Math.round(Math.sin(i / 5) * peak))
const maxOf = (a: Int16Array) => Math.max(...Array.from(a, Math.abs))

describe('a quiet phrase raised before the cloud', () => {
  it('raises a phrase at −40 dBFS by 30 dB at most', () => {
    const out = maxOf(lift(tone(328))) // ≈ −40 dBFS
    expect(out).toBeGreaterThan(328 * 30)
    expect(out).toBeLessThanOrEqual(Math.ceil(328 * 31.7))
  })
  it('raises a phrase at −26 dBFS to about −6', () => {
    expect(maxOf(lift(tone(1640)))).toBeGreaterThan(15000)
  })
  it('leaves a normal phrase and silence alone', () => {
    const loud = tone(16000)
    expect(lift(loud)).toBe(loud)
    const quiet = new Int16Array(100)
    expect(lift(quiet)).toBe(quiet)
  })
})
