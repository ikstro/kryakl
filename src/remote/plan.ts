// Groq's free plan as Kryakl uses it (read from console.groq.com/docs/rate-limits
// on 2026-11-23): which model does what, and the plan's numbers. Pure, so the
// pages can name them too.

/** Dictation and recordings each on a model of their own, so they do not share a day's sound. */
export const GROQ_SPEECH = { dictation: 'whisper-large-v3', recordings: 'whisper-large-v3-turbo' } as const

/** A speech model's name as a person reads it: "whisper-large-v3" → "Whisper large-v3", its turbo "Whisper large-v3 turbo". */
export function speechModelName(id: string): string {
  const m = /^whisper-(.+?)(-turbo)?$/.exec(id)
  return m ? `Whisper ${m[1]}${m[2] ? ' turbo' : ''}` : id
}

export const GROQ_MODELS: readonly string[] = [GROQ_SPEECH.dictation, GROQ_SPEECH.recordings, 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']

/**
 * The free plan's numbers, each model on its own. Speech since Groq cut it (2026-12-15: its headers said 100 requests
 * a day for whisper-large-v3 on the owner's key, and its rate-limits page 10 a minute, 1.8K seconds an hour, 7.2K a day).
 * Chat as the owner's console showed on 2026-12-16 (Settings › Limits): gpt-oss-120b, gpt-oss-20b and qwen3.8-27b
 * 10 requests a minute, 100 a day, 8K tokens a minute, 200K a day.
 */
export const GROQ_FREE = {
  speech: { perMinute: 10, perDay: 100, secondsPerHour: 1800, secondsPerDay: 7200 },
  chat: { perMinute: 10, perDay: 100, tokensPerMinute: 8000, tokensPerDay: 200_000 },
} as const

export const isSpeechModel = (model: string) => model.startsWith('whisper-')
