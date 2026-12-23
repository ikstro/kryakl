import { describe, expect, it } from 'vitest'

import { Clouds, type CloudsOptions } from './clouds'
import { RemoteError, type ChatAsk, type Heard, type TranscribeAsk } from './groq'

const ask = { messages: [], maxTokens: 1, temperature: 0 } as ChatAsk
const sound = {} as TranscribeAsk
const heard = (text: string): Heard => ({ text, language: '', seconds: 1, segments: [], words: [] })

function made(over: Partial<CloudsOptions> = {}) {
  const calls: string[] = []
  const faults: Record<string, RemoteError | undefined> = {}
  const clock = { now: 1_000_000 }
  let groqWait = 0
  const service = (name: string) => ({
    name,
    ask: async () => {
      calls.push(name)
      if (faults[name]) throw faults[name]
      return { content: name, model: name, cut: false }
    },
    transcribe: async () => {
      calls.push(name)
      if (faults[name]) throw faults[name]
      return heard(name)
    },
  })
  const groq = { ...service('Groq'), ownWait: () => groqWait, speechWait: () => groqWait, speechBy: () => 'Groq' as const }
  const clouds = new Clouds({ groq, groqTexts: () => true, groqSpeech: () => true, texts: () => [service('ChatGPT'), service('Gemini')], ears: () => [service('Gemini')], last: () => undefined, first: () => false, now: () => clock.now, ...over })
  return { clouds, calls, faults, clock, service, wait: (ms: number) => (groqWait = ms) }
}

describe('Clouds', () => {
  it('asks Groq first, the subscriptions once its limit is out', async () => {
    const m = made()
    expect((await m.clouds.ask('check', ask)).content).toBe('Groq')
    m.wait(3_600_000)
    expect(m.clouds.textBy('check')).toBe('ChatGPT')
    expect((await m.clouds.ask('check', ask)).content).toBe('ChatGPT')
    expect(m.clouds.speechWait()).toBe(0)
    expect((await m.clouds.transcribe(sound)).text).toBe('Gemini')
  })
  it('asks the subscriptions first when the person says so', async () => {
    const m = made({ first: () => true })
    expect((await m.clouds.ask('talk', ask)).content).toBe('ChatGPT')
    expect(m.clouds.speechBy()).toBe('Gemini')
  })
  it('goes on to the next at a fault, and lets the failed one rest', async () => {
    const m = made({ first: () => true })
    m.faults.ChatGPT = new RemoteError('limit', 'x', 900, 'ChatGPT')
    expect((await m.clouds.ask('check', ask)).content).toBe('Gemini')
    await m.clouds.ask('check', ask)
    expect(m.calls).toEqual(['ChatGPT', 'Gemini', 'Gemini'])
    expect(m.clouds.outUntil('ChatGPT')).toBe(m.clock.now + 900_000)
    m.faults.ChatGPT = undefined
    m.clock.now += 901_000
    expect((await m.clouds.ask('check', ask)).content).toBe('ChatGPT')
    expect(m.clouds.outUntil('ChatGPT')).toBeUndefined()
  })
  it('gives the last fault when nobody can, and tries them all again next time', async () => {
    const m = made({ groqTexts: () => false, texts: () => [m0.service('Gemini')] })
    const m0 = made()
    m0.faults.Gemini = new RemoteError('server', 'x', undefined, 'Gemini')
    await expect(m.clouds.ask('check', ask)).rejects.toMatchObject({ service: 'Gemini' })
    await expect(m.clouds.ask('check', ask)).rejects.toMatchObject({ service: 'Gemini' })
    expect(m0.calls).toEqual(['Gemini', 'Gemini'])
  })
  it('stops at the person’s own stop', async () => {
    const stop = new AbortController()
    stop.abort()
    const m = made()
    m.faults.Groq = new RemoteError('timeout', 'x')
    await expect(m.clouds.ask('check', { ...ask, signal: stop.signal })).rejects.toThrow()
    expect(m.calls).toEqual(['Groq'])
  })
  it('leaves Groq as it was with no subscription on', async () => {
    const m = made({ texts: () => [], ears: () => [] })
    m.faults.Groq = new RemoteError('limit', 'x', 900)
    await expect(m.clouds.ask('check', ask)).rejects.toMatchObject({ fault: 'limit' })
    expect(m.clouds.textBy('check')).toBe('Groq')
  })
  it('keeps Cloudflare for the last', async () => {
    const m = made({ last: () => made().service('Cloudflare') })
    for (const name of ['Groq', 'ChatGPT', 'Gemini']) m.faults[name] = new RemoteError('offline', 'x', undefined, name)
    expect((await m.clouds.ask('check', ask)).content).toBe('Cloudflare')
  })
})
