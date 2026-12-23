import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { unzip } from './download'
import { cleanText, fitEncoded, issueUrl, mailUrl, makeReport, reportName, settingsSummary } from './report'

const names = { you: ['creoo', 'creoo'], computer: 'DESKTOP-K7' }
const facts = { version: '0.11.2', build: '', electron: '39.0.0', windows: '10.0.26300', arch: 'x64' }

describe('cleanText', () => {
  it('hides the account and the computer, in paths and in words, and leaves longer words alone', () => {
    const line = 'left in C:\\Users\\creoo\\AppData\\Local\\Altype; "C:\\\\Users\\\\creoo\\\\x"; c:/users/Creoo/a; creoo on DESKTOP-K7; creoosaurus'
    expect(cleanText(line, names)).toBe('left in C:\\Users\\<you>\\AppData\\Local\\Altype; "C:\\\\Users\\\\<you>\\\\x"; c:/users/<you>/a; <you> on <computer>; creoosaurus')
  })

  it('hides a short name in a path only', () => {
    expect(cleanText('C:\\Users\\al\\x, al said', { you: ['al'], computer: 'PC' })).toBe('C:\\Users\\<you>\\x, al said')
  })

  it('cuts a Hugging Face key and a bearer token', () => {
    expect(cleanText('token hf_AbCdEf1234567890 sent; Authorization: Bearer 9f8e7d6c5b4a3210', names)).toBe('token hf_… sent; Authorization: Bearer …')
  })

  it('cuts a Groq key', () => {
    expect(cleanText('key gsk_AbCdEf1234567890xyz refused', names)).toBe('key gsk_… refused')
  })
})

describe('settingsSummary', () => {
  it('a microphone is only said to be chosen', () => {
    expect(settingsSummary({ videoSound: { mic: true, system: false, micName: 'Headset of Ann' } }).videoSound).toEqual({ mic: true, system: false, micName: 'set, not shown' })
    expect(settingsSummary({ videoSound: { mic: true, system: false, micName: '' } }).videoSound).toEqual({ mic: true, system: false, micName: '' })
  })

  it("counts the person's own lists and keeps the rest", () => {
    expect(settingsSummary({ theme: 'dark', keepWords: ['ghbdtn', 'hello'], vocabulary: [], apps: [{ exe: 'code.exe' }], languages: ['uk'] })).toEqual({
      theme: 'dark',
      keepWords: '2 not shown',
      vocabulary: '0 not shown',
      apps: '1 not shown',
      languages: ['uk'],
    })
    expect(settingsSummary({ talkAbout: 'I am Alex, a designer.', talkLevel: 'B1' })).toEqual({ talkAbout: '22 characters, not shown', talkLevel: 'B1' })
    expect(settingsSummary({ dictateEdit: true, dictateEditStyle: 'own', dictateEditOwn: 'Пиши короче.' })).toEqual({ dictateEdit: true, dictateEditStyle: 'own', dictateEditOwn: '12 characters, not shown' })
  })
})

describe('links', () => {
  it('cuts a text to fit once encoded, a Cyrillic letter taking six', () => {
    expect(fitEncoded('hello', 100)).toBe('hello')
    const cut = fitEncoded('привет мир', 40)
    expect(encodeURIComponent(cut).length).toBeLessThanOrEqual(40)
    expect(cut.endsWith('…')).toBe(true)
  })

  it('makes an email that Windows hands over whole, however long the text', () => {
    const url = mailUrl(`Перевод не работает\n${'очень длинный текст '.repeat(200)}`, facts, 'Kryakl report 2026-10-31 14-05.zip')
    expect(url.length).toBeLessThanOrEqual(1800)
    expect(url.startsWith('mailto:ikstro.design@gmail.com?subject=')).toBe(true)
    const body = decodeURIComponent(url.slice(url.indexOf('&body=') + 6))
    expect(body).toContain('Kryakl 0.11.2 · Windows 10.0.26300 x64')
    expect(body).toContain('please attach "Kryakl report 2026-10-31 14-05.zip"')
    expect(decodeURIComponent(url.slice(url.indexOf('subject=') + 8, url.indexOf('&body=')))).toBe('Kryakl 0.11.2: Перевод не работает')
  })

  it('makes a GitHub issue with a title from the first line', () => {
    const url = issueUrl('The card stays empty\nafter Ctrl+C twice', facts, 'r.zip')
    expect(url.startsWith('https://github.com/ikstro/kryakl/issues/new?title=The%20card%20stays%20empty&body=')).toBe(true)
    expect(decodeURIComponent(url.slice(url.indexOf('&body=') + 6))).toContain('drag `r.zip` here')
  })

  it('names a report by the local time', () => {
    expect(reportName(new Date(2026, 9, 31, 14, 5))).toBe('Kryakl report 2026-10-31 14-05.zip')
  })
})

describe('makeReport', () => {
  const temp: string[] = []
  const dir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kryakl-report-test-'))
    temp.push(d)
    return d
  }
  afterEach(() => {
    for (const d of temp.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  it('takes the logs and the computer, cleaned, and never the speech settings or the lists', async () => {
    const home = dir()
    fs.writeFileSync(path.join(home, 'kryakl.log'), 'start: Kryakl\ncopy: came in 30 ms from C:\\Users\\creoo\\Code.exe\n')
    fs.writeFileSync(path.join(home, 'kryakl.old.log'), 'before\n')
    fs.writeFileSync(path.join(home, 'speech.log'), 'whoami hf_AbCdEf1234567890\n')
    fs.writeFileSync(path.join(home, 'device.json'), '{"cpu":"i9"}')
    fs.writeFileSync(path.join(home, 'speech.json'), '{"hfToken":"hf_secret1234567890"}')
    fs.writeFileSync(path.join(home, 'words.json'), '[]')
    const out = path.join(dir(), 'Reports', 'r.zip')
    await makeReport({ dir: home, out, message: 'It broke', facts, status: ['Speech engine: ready'], settings: { keepWords: ['secret'] }, names, at: new Date() })
    const opened = dir()
    await unzip(out, opened)
    expect(fs.readdirSync(opened).sort()).toEqual(['device.json', 'kryakl.log', 'kryakl.old.log', 'report.txt', 'speech.log'])
    expect(fs.readFileSync(path.join(opened, 'kryakl.log'), 'utf8')).toContain('C:\\Users\\<you>\\Code.exe')
    expect(fs.readFileSync(path.join(opened, 'speech.log'), 'utf8')).toBe('whoami hf_…\n')
    const report = fs.readFileSync(path.join(opened, 'report.txt'), 'utf8')
    expect(report).toContain('It broke')
    expect(report).toContain('"keepWords": "1 not shown"')
    expect(report).not.toContain('secret')
    expect(report).toContain('Dictation recorded for this report: none')
  })

  it('takes the dictated phrases the person recorded for it, numbered oldest first, their names hidden', async () => {
    const home = dir()
    fs.writeFileSync(path.join(home, 'kryakl.log'), 'start: Kryakl\n')
    const sounds = dir()
    fs.writeFileSync(path.join(sounds, 'a.wav'), 'first')
    fs.writeFileSync(path.join(sounds, 'b.wav'), 'second')
    const phrase = (at: number, heard: string, typed: string) => ({ id: `x-${at}`, at, seconds: 2.5, mode: 'type', language: 'ru', sure: 0.9, heard, typed })
    const out = path.join(dir(), 'r.zip')
    await makeReport({
      dir: home,
      out,
      message: '',
      facts,
      status: [],
      settings: {},
      names,
      at: new Date(),
      // Newest first, as the store lists them.
      captures: [
        { phrase: { ...phrase(2000, 'второе', ''), error: 'Nothing was heard' }, sound: path.join(sounds, 'b.wav') },
        { phrase: phrase(1000, 'привет от creoo', 'Привет от creoo.'), sound: path.join(sounds, 'a.wav') },
      ],
    })
    const opened = dir()
    await unzip(out, opened)
    expect(fs.readdirSync(path.join(opened, 'dictation')).sort()).toEqual(['01.wav', '02.wav', 'phrases.txt'])
    expect(fs.readFileSync(path.join(opened, 'dictation', '01.wav'), 'utf8')).toBe('first')
    const list = fs.readFileSync(path.join(opened, 'dictation', 'phrases.txt'), 'utf8')
    expect(list).toContain('01.wav')
    expect(list).toContain('typed: Привет от <you>.')
    expect(list).toContain('typed: (nothing)')
    expect(list).toContain('error: Nothing was heard')
    expect(list).not.toContain('creoo')
    expect(fs.readFileSync(path.join(opened, 'report.txt'), 'utf8')).toContain('Dictation recorded for this report: 2 phrases')
  })
})

it('cuts a Google key and a sign-in token out of a log', () => {
  const text = cleanText('key AIzaSyA1234567890abc and AQ.Ab8RN6abcdef123456 and eyJhbGciOiJSUzI1.eyJzdWIiOiJ1c2.c2lnbmF0dXJl', { you: [], computer: 'desk' })
  expect(text).toBe('key AIza… and AQ.… and eyJ…')
})
