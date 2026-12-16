// Both clouds' free day at a glance (2026-12-16, the owner: "как нам показывать
// правильно лимиты для обоих"), for Models › Cloud and the tray's menu alike:
// each service with a saved key, the one asked first on top, how much of its
// free day is spent, and, while it refuses for its limit, when it takes
// requests again. Cloudflare's day starts at 00:00 UTC; Groq's is the last 24
// hours. Pure: main gathers the numbers, pages and the tray draw them.

import { formatDate, numberText, t } from '../i18n'

export type CloudService = 'cloudflare' | 'groq'

export type CloudDay = {
  service: CloudService
  /** The free day spent, 0 to 100 (100 while the service refuses for its limit); a little use reads as 1. */
  percent: number
  /** While out: when it takes requests again (ms since the epoch). */
  back?: number
  /** Cloudflare: minutes of speech heard today and about how many the day holds; Groq: dictated phrases (requests) and the 100 a day. */
  speech: number
  speechOf: number
  /** Asked first of the two. */
  first: boolean
  /** Cloudflare's next day (00:00 UTC). */
  resets?: number
}

export type CloudInput = {
  now: number
  cloudFirst: boolean
  cloudflare?: { neurons: number; neuronsPerDay: number; minutes: number; minutesPerDay: number; outFor: number; resets: number }
  groq?: { share: number; out: boolean; back?: number; phrases: number; phrasesPerDay: number }
}

const percentOf = (share: number) => (share > 0 ? Math.min(100, Math.max(1, Math.round(share * 100))) : 0)

/** Each cloud with a key, the one asked first on top. */
export function cloudDays(i: CloudInput): CloudDay[] {
  const both = !!i.cloudflare && !!i.groq
  const out: CloudDay[] = []
  if (i.cloudflare) {
    const c = i.cloudflare
    const away = c.outFor > 0
    out.push({
      service: 'cloudflare',
      percent: away ? 100 : percentOf(c.neurons / c.neuronsPerDay),
      ...(away ? { back: i.now + c.outFor } : {}),
      speech: Math.round(c.minutes),
      speechOf: Math.round(c.minutesPerDay),
      first: !both || i.cloudFirst,
      resets: c.resets,
    })
  }
  if (i.groq) {
    const g = i.groq
    out.push({
      service: 'groq',
      percent: g.out ? 100 : percentOf(g.share),
      ...(g.out && g.back ? { back: g.back } : {}),
      speech: g.phrases,
      speechOf: g.phrasesPerDay,
      first: !both || !i.cloudFirst,
    })
  }
  return out.sort((a, b) => Number(b.first) - Number(a.first))
}

const NAMES: Record<CloudService, string> = { cloudflare: 'Cloudflare', groq: 'Groq' }

/** 14:20 today, else "17 December, 14:20". */
function when(at: number, now: number): string {
  const time = { hour: '2-digit', minute: '2-digit' } as const
  return new Date(at).toDateString() === new Date(now).toDateString() ? formatDate(new Date(at), time) : formatDate(new Date(at), { day: 'numeric', month: 'long', ...time })
}

/** "Cloudflare 3 %", the tray's head. */
export const cloudShort = (d: CloudDay) => `${NAMES[d.service]} ${d.back ? '✕' : `${d.percent} %`}`

/** The service's name and what is left of its day, a line. */
export function cloudLine(d: CloudDay, now: number): { name: string; line: string } {
  const name = NAMES[d.service]
  if (d.back) return { name, line: t('cloud.dayOut', { time: when(d.back, now) }) }
  const line =
    d.service === 'cloudflare'
      ? t('cloud.dayCf', { n: d.percent, m: numberText(d.speech), of: numberText(d.speechOf), time: when(d.resets ?? now, now) })
      : t('cloud.dayGroq', { n: d.percent, used: numberText(d.speech), of: numberText(d.speechOf) })
  return { name, line }
}
