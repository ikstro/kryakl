// What the subscriptions spent, in words, for Home, the subscriptions' page and the tray's menu alike.

import { numberText, t } from '../i18n'
import type { Tally } from './spend'
import { duration } from './usagetext'

/** Google AI Pro's credit a month, in dollars (aistudio.google.com/docs/google-ai-plans, read 2026-12-23). */
const PRO_CREDIT = 10

/** "about $1.27"; a cent not yet spent says so, never "$0.00"; "$0" for nothing. */
export function moneyText(usd: number): string {
  if (!usd) return '$0'
  return usd < 0.01 ? t('spend.less', { usd: numberText(0.01, 2) }) : t('spend.about', { usd: numberText(usd, 2) })
}

/** "13 % of the $10 Google AI Pro gives a month"; a little reads as "less than 1 %". */
export function creditText(usd: number): string {
  const percent = (usd / PRO_CREDIT) * 100
  return percent < 1 ? t('spend.creditLittle', { usd: PRO_CREDIT }) : t('spend.credit', { n: Math.round(percent), usd: PRO_CREDIT })
}

/** "dictation: 12 min · texts: 34 requests, 18K tokens"; '' when nothing was sent. */
export function amountText(tally: Tally): string {
  const { speech, texts } = tally
  const thousands = Math.round(texts.tokens / 1000)
  return [
    speech.requests ? t('spend.speech', { time: speech.seconds < 60 ? t('spend.seconds', { s: Math.ceil(speech.seconds) }) : duration(speech.seconds) }) : '',
    texts.requests ? t('spend.texts', { n: texts.requests }) + (thousands ? `, ${t('spend.tokens', { n: numberText(thousands) })}` : '') : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Today in a line: what was sent, or that nothing was. */
export const todayText = (tally: Tally): string => t('spend.todayLine', { what: amountText(tally) || t('spend.nothing') })
