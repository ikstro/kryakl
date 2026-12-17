// Talk far behind the person's voice, left out of a dictated phrase (2026-12-17, the owner:
// a radio in the kitchen came out as "Пугина. Ленки Дин." after his own words, heard by
// DeepInfra). A phrase that is quiet as a whole is raised before it is sent (lift.ts), the
// background with it, and Whisper writes any speech it hears. So each sentence Whisper gives
// back is measured where it lies in the sound as it came from the microphone: one whose
// loudest speech is `QUIET_DB` or more under the phrase's own voice (its loudest sentence so
// far) was not said into the microphone, and is dropped. The person's own quiet words sit in
// a sentence with their louder ones, so they stay.

import { FRAME, RATE, frameDb } from './pieces'

/** A sentence this far (dB) under the phrase's voice is background talk. */
export const QUIET_DB = 20

/** A sentence's loudness: its loudest frames (the 90th percentile of its 30 ms frames), in dBFS, from the sound as recorded. */
export function loudnessOf(pcm: Int16Array, start: number, end: number): number {
  const from = Math.max(0, Math.floor(start * RATE))
  const to = Math.min(pcm.length, Math.ceil(end * RATE))
  const frames: number[] = []
  for (let i = from; i + FRAME <= to; i += FRAME) frames.push(frameDb(pcm, i, i + FRAME))
  if (!frames.length) return -Infinity
  frames.sort((a, b) => a - b)
  return frames[Math.min(frames.length - 1, Math.floor(frames.length * 0.9))]!
}

export type Sentence = { start: number; end: number; text: string }

/**
 * The sentences said into the microphone: `voice` is the phrase's voice so far (dBFS, -Infinity
 * at its start), and comes back with this piece's loudest sentence counted in. `dropped`, how
 * many were background; `under`, how far (dB) each sentence is under the voice.
 */
export function ownSentences<S extends Sentence>(pcm: Int16Array, sentences: readonly S[], voice: number): { kept: S[]; dropped: number; voice: number; under: number[] } {
  const loud = sentences.map(s => loudnessOf(pcm, s.start, s.end))
  const top = Math.max(voice, ...loud)
  // The sentences after the last one in the person's voice.
  let last = sentences.length
  while (last > 0 && loud[last - 1]! < top - QUIET_DB) last--
  const under = loud.map(db => (Number.isFinite(db) && Number.isFinite(top) ? Math.round(top - db) : 0))
  return { kept: sentences.slice(0, last), dropped: sentences.length - last, voice: top, under }
}
