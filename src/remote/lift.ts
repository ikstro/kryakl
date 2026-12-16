// A quiet phrase made louder before it goes to the cloud (engine/audio.py `lift`, the same rule).
// Measured on the owner's DeepInfra key, 2026-12-16: FLEURS clips peaking near −40 dBFS lost whole spans
// (English 36 % of words wrong, one answer empty); the same clips raised to a normal level, 5.5–8.5 %.

const LIFT_BELOW = -20 // dBFS: a phrase whose loudest sound is under it is raised
const LIFT_TO = -6
const LIFT_MOST = 30 // dB at most

/** 16-bit PCM, raised when its loudest sound (past single clicks: the 99.9th percentile) is under LIFT_BELOW. */
export function lift(pcm: Int16Array): Int16Array {
  if (!pcm.length) return pcm
  const sorted = Float64Array.from(pcm, Math.abs).sort()
  const peak = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.999))]! / 32768
  if (peak <= 0) return pcm
  const db = 20 * Math.log10(peak)
  if (db >= LIFT_BELOW) return pcm
  const gain = Math.min(10 ** ((LIFT_TO - db) / 20), 10 ** (LIFT_MOST / 20))
  return Int16Array.from(pcm, s => Math.max(-32768, Math.min(32767, Math.round(s * gain))))
}
