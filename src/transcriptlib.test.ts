import { describe, expect, it } from 'vitest'
import { byMonth, copiedText, expired, stats, type LibRow } from './transcriptlib'

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).toISOString()
const row = (id: string, created: string, status = 'done', source = 'meet', duration = 600): LibRow => ({ id, created, status, source, duration })
const NOW = new Date(2026, 11, 9, 15).getTime()

describe('expired', () => {
  const rows = [
    row('new', at(2026, 12, 1)),
    row('old', at(2026, 6, 1)),
    row('oldFailed', at(2026, 5, 1), 'failed'),
    row('oldWorking', at(2026, 5, 1), 'working'),
    row('oldRecording', at(2026, 5, 1), 'recording'),
    row('oldQueued', at(2026, 5, 1), 'queued'),
  ]
  it('keeps everything for good by default', () => expect(expired(rows, 0, NOW)).toEqual([]))
  it('lets go of what is older, done or failed, never what is under way', () => {
    expect(expired(rows, 90, NOW).map(r => r.id)).toEqual(['old', 'oldFailed'])
  })
  it('counts from when the transcript was made', () => expect(expired(rows, 365, NOW)).toEqual([]))
})

describe('byMonth', () => {
  it('groups the newest-first rows by month with their counts and time', () => {
    const months = byMonth([row('a', at(2026, 12, 8), 'done', 'meet', 60), row('b', at(2026, 12, 1), 'done', 'file', 120), row('c', at(2026, 11, 30))])
    expect(months.map(m => [m.month, m.count, m.seconds])).toEqual([
      ['2026-12', 2, 180],
      ['2026-11', 1, 600],
    ])
  })
})

describe('stats', () => {
  it('counts the library and this month, its meetings and the failed', () => {
    const s = stats([row('a', at(2026, 12, 8)), row('b', at(2026, 12, 2), 'failed', 'meet', 0), row('c', at(2026, 12, 1), 'done', 'file', 300), row('d', at(2026, 10, 1))], NOW)
    expect(s).toEqual({ count: 4, seconds: 1500, monthCount: 3, monthSeconds: 900, monthMeetings: 2, failed: 1 })
  })
})

describe('copiedText', () => {
  it('copies a part of one line as it is', () => expect(copiedText([{ who: 'Lena', at: '5:45', text: ' очень  приятно ' }])).toBe('очень приятно'))
  it('says who and when over several lines, a speaker’s lines joined', () => {
    expect(
      copiedText([
        { who: 'Me', at: '5:15', text: 'Салют.' },
        { who: 'Me', at: '5:20', text: 'Да, это было' },
        { who: 'Lena', at: '5:45', text: 'Очень приятно.' },
        { who: 'Lena', at: '5:50', text: '' },
      ]),
    ).toBe('Me (5:15): Салют. Да, это было\n\nLena (5:45): Очень приятно.')
  })
  it('writes the time alone where nobody is named (one voice)', () => {
    expect(copiedText([{ who: '', at: '0:01', text: 'One' }, { who: '', at: '0:05', text: 'Two' }])).toBe('0:01 One\n\n0:05 Two')
  })
})
