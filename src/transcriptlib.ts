// The library of transcripts, without the page: what the Recordings page counts,
// how the list is grouped by month, which transcripts the keeping rule lets go,
// and how a piece of a transcript is copied. Pure, tested (2026-12-09, the owner:
// "нет очистки", "нет статистики", "нет возможности скопировать текст частично").

/** What the library's rows carry that these need (the engine's `GET /transcripts`). */
export type LibRow = { id: string; source: string; created: string; duration: number; status: string }

/** How long transcripts are kept, in days; 0 keeps them for good (the default). */
export const KEEP_DAYS = [0, 90, 180, 365] as const
export type KeepDays = (typeof KEEP_DAYS)[number]

const DAY_MS = 86_400_000

/** A transcript being recorded or made is never let go, whatever its age. */
const settled = (r: LibRow) => r.status === 'done' || r.status === 'failed'

/** The transcripts older than `days` (by when they were made) that may go now; none when `days` is 0. */
export function expired(rows: LibRow[], days: number, now = Date.now()): LibRow[] {
  if (!days || days <= 0) return []
  const before = now - days * DAY_MS
  return rows.filter(r => settled(r) && Date.parse(r.created) < before)
}

/** "2026-12": the month a transcript was made in, by the computer's own clock. */
export function monthOf(created: string | number): string {
  const d = new Date(created)
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export type Month<R extends LibRow> = { month: string; rows: R[]; count: number; seconds: number }

/** The rows, newest first as the engine gives them, in months: each with its count and its time. */
export function byMonth<R extends LibRow>(rows: R[]): Month<R>[] {
  const out: Month<R>[] = []
  for (const r of rows) {
    const month = monthOf(r.created)
    let m = out[out.length - 1]
    if (!m || m.month !== month) out.push((m = { month, rows: [], count: 0, seconds: 0 }))
    m.rows.push(r)
    m.count++
    m.seconds += r.duration || 0
  }
  return out
}

export type Stats = {
  /** Every transcript in the library. */
  count: number
  seconds: number
  /** Made this calendar month. */
  monthCount: number
  monthSeconds: number
  /** Meetings (recorded in Chrome) this month. */
  monthMeetings: number
  failed: number
}

export function stats(rows: LibRow[], now = Date.now()): Stats {
  const month = monthOf(now)
  const s: Stats = { count: 0, seconds: 0, monthCount: 0, monthSeconds: 0, monthMeetings: 0, failed: 0 }
  for (const r of rows) {
    s.count++
    s.seconds += r.duration || 0
    if (r.status === 'failed') s.failed++
    if (monthOf(r.created) !== month) continue
    s.monthCount++
    s.monthSeconds += r.duration || 0
    if (r.source === 'meet') s.monthMeetings++
  }
  return s
}

/** A line of a transcript as it is copied: who, when, and the part of it selected. */
export type Piece = { who: string; at: string; text: string }

/**
 * A selection copied from a transcript: one line's part alone is its text as it is;
 * a selection over several lines says who spoke and when, one paragraph a speaker
 * ("Lena (5:45): …"), a speaker's lines in a row joined.
 */
export function copiedText(pieces: Piece[]): string {
  const said = pieces.map(p => ({ ...p, text: p.text.replace(/\s+/g, ' ').trim() })).filter(p => p.text)
  if (!said.length) return ''
  if (said.length === 1) return said[0]!.text
  const out: Piece[] = []
  for (const p of said) {
    const last = out[out.length - 1]
    if (last && p.who && last.who === p.who) last.text += ` ${p.text}`
    else out.push({ ...p })
  }
  return out.map(p => (p.who ? `${p.who} (${p.at}): ${p.text}` : `${p.at} ${p.text}`)).join('\n\n')
}
