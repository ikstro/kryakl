import { describe, expect, it, vi } from 'vitest'

import { Gemini, heardText, localesOf } from './gemini'
import type { TranscribeAsk } from './groq'
import { Spend } from './spend'

const KEY = 'AQ.testtesttesttesttesttest'
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
function made(...answers: (Response | Error)[]) {
  const spend = new Spend()
  const request = vi.fn(async (_url: string, _init: RequestInit) => {
    const next = answers.shift()!
    if (next instanceof Error) throw next
    return next
  })
  return { spend, request, gemini: new Gemini({ key: () => KEY, spend, fetch: request as unknown as typeof fetch }) }
}
const phrase: TranscribeAsk = { model: 'x', audio: new Uint8Array([1, 2, 3]), mime: 'audio/wav', name: 'a.wav', seconds: 60, languages: ['ru', 'uk', 'en'], names: ['Kryakl'], prompt: 'Kryakl.' }
const sent = (request: { mock: { calls: [string, RequestInit][] } }, n = 0) => JSON.parse(request.mock.calls[n]![1].body as string) as Record<string, never>

describe('Gemini', () => {
  it('hears a phrase: the languages and the names go along, nothing is stored, the key stays in the header', async () => {
    const { gemini, request, spend } = made(answer({ status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: 'Привет, ' }, { type: 'text', text: 'мир.' }] }] }))
    expect(await gemini.transcribe(phrase)).toMatchObject({ text: 'Привет, мир.', language: '', by: 'Gemini', seconds: 60 })
    const [url, init] = request.mock.calls[0]!
    expect(url).not.toContain(KEY)
    expect(init).toMatchObject({ redirect: 'error', headers: { 'x-goog-api-key': KEY } })
    expect(sent(request)).toMatchObject({ store: false, input: [{ type: 'audio', mime_type: 'audio/wav', data: 'AQID' }], generation_config: { transcription_config: { language_codes: ['ru-RU', 'uk-UA', 'en-US'], custom_vocabulary: ['Kryakl'] } } })
    expect(spend.usd).toBeCloseTo(0.0032)
  })
  it('gives no language hint when one of them has no name there', () => {
    expect(localesOf(['ru', 'xx'])).toEqual([])
  })
  it('takes the output alone', () => {
    expect(heardText({ steps: [{ type: 'user_input', content: [{ type: 'text', text: 'no' }] }] })).toBe('')
  })
  it('answers a text as JSON, with the instructions apart and the thinking least', async () => {
    const { gemini, request } = made(answer({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1_000_000, candidatesTokenCount: 0 } }))
    const out = await gemini.ask('check', { messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }, { role: 'assistant', content: 'A' }], maxTokens: 100, temperature: 0, schema: { name: 'x', schema: { type: 'object' } } })
    expect(out).toMatchObject({ content: '{"a":1}', cut: false })
    expect(sent(request)).toMatchObject({ store: false, systemInstruction: { parts: [{ text: 'S' }] }, contents: [{ role: 'user' }, { role: 'model' }], generationConfig: { thinkingConfig: { thinkingLevel: 'MINIMAL' }, responseJsonSchema: { type: 'object' } } })
  })
  it('tells a refused key, an empty balance, a free project and a broken connection apart', async () => {
    const { gemini, spend } = made(
      answer([{ error: { code: 400, details: [{ reason: 'API_KEY_INVALID' }] } }], 400),
      answer({ error: { message: 'Your prepayment credits are depleted.' } }, 429),
      answer({ error: { message: 'Quota exceeded: free_tier_requests', details: [{ retryDelay: '31s' }] } }, 429),
      new TypeError('fetch failed'),
    )
    const fault = () => gemini.transcribe(phrase).then(() => undefined, (e: { fault: string; retryAfter?: number; service: string }) => e)
    expect(await fault()).toMatchObject({ fault: 'key', service: 'Gemini' })
    expect(await fault()).toMatchObject({ fault: 'limit' })
    expect(spend.empty).toBe(true)
    expect(await fault()).toMatchObject({ fault: 'limit', retryAfter: 31 })
    expect(spend.free).toBe(true)
    expect(await fault()).toMatchObject({ fault: 'offline' })
  })
})

it('counts the money of this month alone', () => {
  let now = new Date(2026, 11, 31, 12).getTime()
  const spend = new Spend(undefined, () => now)
  spend.speech(60, 1.5)
  spend.text(900, 0.5)
  expect(spend.usd).toBe(2)
  now += 86_400_000
  expect(spend.usd).toBe(0)
})
