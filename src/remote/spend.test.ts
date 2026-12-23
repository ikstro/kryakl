import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setUiLanguage } from '../i18n'
import { noTally, Spend } from './spend'
import { amountText, creditText, moneyText, todayText } from './spendtext'

const dirs: string[] = []
function file(content?: object): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-'))
  dirs.push(dir)
  const at = path.join(dir, 'gemini.json')
  if (content) fs.writeFileSync(at, JSON.stringify(content))
  return at
}
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12).getTime()

afterEach(() => {
  setUiLanguage('en')
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('what the subscriptions spent', () => {
  it('keeps today and the month apart, dictation and texts apart, over a restart', () => {
    const f = file()
    let now = at(12, 22)
    const changed = vi.fn()
    const first = new Spend(f, () => now, changed)
    first.speech(30, 0.002)
    now = at(12, 23)
    first.text(1500, 0.001)
    first.flush()
    expect(changed).toHaveBeenCalledTimes(2)
    const view = new Spend(f, () => now).view()
    expect(view.today).toEqual({ ...noTally(), usd: 0.001, texts: { requests: 1, tokens: 1500 } })
    expect(view.month).toMatchObject({ speech: { requests: 1, seconds: 30 }, texts: { requests: 1 } })
    expect(view.month.usd).toBeCloseTo(0.003)
  })
  it('takes over the month’s sum the first count kept, in the month and in no day', () => {
    const f = file({ month: '2026-12', usd: 0.25, empty: true, free: false })
    const spend = new Spend(f, () => at(12, 23))
    expect(spend.view()).toEqual({ today: noTally(), month: { ...noTally(), usd: 0.25 } })
    expect(spend.empty).toBe(true)
    expect(new Spend(f, () => at(1, 1)).usd).toBe(0)
  })
  it('reads a broken file as nothing spent', () => {
    expect(new Spend(file({ days: { '2026-12-23': { usd: 'x' }, junk: 1 } }), () => at(12, 23)).view().month).toEqual(noTally())
  })
})

describe('in words', () => {
  it('never says $0.00 for money that was spent', () => {
    expect([0, 0.0023, 0.42].map(moneyText)).toEqual(['$0', 'less than $0.01', 'about $0.42'])
    expect([0.0023, 1.27].map(creditText)).toEqual(['less than 1 % of the $10 Google AI Pro gives a month', '13 % of the $10 Google AI Pro gives a month'])
  })
  it('names what was sent, or that nothing was', () => {
    const tally = { usd: 0, speech: { requests: 6, seconds: 43.1 }, texts: { requests: 2, tokens: 7200 } }
    expect(amountText(tally)).toBe('dictation: 44 s · texts: 2 requests, 7K tokens')
    expect(todayText(noTally())).toBe('today · nothing sent')
    setUiLanguage('ru')
    expect(amountText(tally)).toBe('диктовка: 44 с · тексты: 2 запроса, 7 тыс. токенов')
  })
})
