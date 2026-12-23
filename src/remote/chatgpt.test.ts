import { describe, expect, it, vi } from 'vitest'

import { ChatGpt, events, pickModel, readModels } from './chatgpt'
import type { ChatAsk } from './groq'
import { Spend } from './spend'

const MODELS = { models: [{ slug: 'gpt-6.3-astra', display_name: 'Astra', visibility: 'list' }, { slug: 'gpt-6-luna', display_name: 'Luna', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' }] }
const stream = (...list: object[]) => new Response(list.map(e => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 })
const delta = (text: string) => ({ type: 'response.output_text.delta', delta: text })
const done = { type: 'response.completed' }
const error = (status: number, code: string, param?: string) => new Response(JSON.stringify({ error: { code, param } }), { status })
const ask: ChatAsk = { messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }], maxTokens: 10, temperature: 0, schema: { name: 'x', schema: { type: 'object' } } }

function made(...answers: Response[]) {
  const request = vi.fn(async (url: string, _init: RequestInit) => (url.endsWith('/models') ? new Response(JSON.stringify(MODELS)) : answers.shift()!))
  const token = vi.fn(async (fresh?: boolean) => (fresh ? 'new' : 'old'))
  const chat = new ChatGpt({ login: { connected: true, token }, model: () => '', fetch: request as unknown as typeof fetch })
  const bodies = () => request.mock.calls.filter(c => c[0].endsWith('/responses')).map(c => JSON.parse(c[1].body as string) as Record<string, unknown>)
  return { chat, request, token, bodies }
}

describe('ChatGPT by the person’s plan', () => {
  it('lists what OpenAI shows and takes the lightest, or the person’s own', () => {
    const models = readModels(MODELS)
    expect(models.map(m => m.name)).toEqual(['Astra', 'Luna'])
    expect(pickModel(models, '')?.name).toBe('Luna')
    expect(pickModel(models, 'gpt-6.3-astra')?.name).toBe('Astra')
    expect(pickModel(models, 'gone')?.name).toBe('Luna')
    expect(pickModel([], '')).toBeUndefined()
  })
  it('streams an answer: nothing stored, no temperature, the instructions apart', async () => {
    const { chat, bodies } = made(stream(delta('{"a"'), delta(':1}'), done))
    expect(await chat.ask('check', ask)).toEqual({ content: '{"a":1}', model: 'gpt-6-luna', cut: false })
    const [body] = bodies()
    expect(body).toMatchObject({ store: false, stream: true, instructions: 'S', input: [{ role: 'user', content: 'U' }], reasoning: { effort: 'none' } })
    expect(Object.keys(body!)).not.toContain('temperature')
  })
  it('leaves out a field the model does not take, once and for good', async () => {
    const { chat, bodies } = made(error(400, 'subscription_sharing_unsupported_capability', 'reasoning.effort'), stream(delta('{}'), done), stream(delta('{}'), done))
    await chat.ask('check', ask)
    await chat.ask('check', ask)
    expect(bodies().map(b => 'reasoning' in b)).toEqual([true, false, false])
  })
  it('renews the sign-in once when it is refused', async () => {
    const { chat, token } = made(error(401, ''), stream(delta('{}'), done))
    await chat.ask('check', ask)
    expect(token.mock.calls.map(c => c[0])).toEqual([false, false, true])
  })
  it('knows the limit, in the answer and in its stream, and an answer cut off', async () => {
    const { chat } = made(error(429, 'subscription_sharing_usage_limit_exceeded'), stream({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }), stream(delta('{}')))
    await expect(chat.ask('check', ask)).rejects.toMatchObject({ fault: 'limit', service: 'ChatGPT' })
    await expect(chat.ask('check', ask)).rejects.toMatchObject({ fault: 'limit' })
    await expect(chat.ask('check', ask)).rejects.toMatchObject({ fault: 'server' })
  })
  it('counts an answer once, with the tokens OpenAI says, and a refusal not at all', async () => {
    const answers = [stream(delta('{}'), { type: 'response.completed', response: { usage: { total_tokens: 640 } } }), error(429, 'subscription_sharing_usage_limit_exceeded')]
    const request = async (url: string) => (url.endsWith('/models') ? new Response(JSON.stringify(MODELS)) : answers.shift()!)
    const spend = new Spend()
    const chat = new ChatGpt({ login: { connected: true, token: async () => 'x' }, model: () => '', spend, fetch: request as unknown as typeof fetch })
    await chat.ask('check', ask)
    await expect(chat.ask('check', ask)).rejects.toMatchObject({ fault: 'limit' })
    expect(spend.view().today.texts).toEqual({ requests: 1, tokens: 640 })
  })
  it('reads events cut anywhere, a letter in two pieces too', async () => {
    const bytes = new TextEncoder().encode('data: {"type":"a","delta":"Привет"}\r\n\r\ndata: {"type":"b"}\r\n\r\n')
    const body = new ReadableStream<Uint8Array>({ start: c => (bytes.forEach(b => c.enqueue(new Uint8Array([b]))), c.close()) })
    const out = []
    for await (const e of events(body)) out.push(e)
    expect(out).toEqual([{ type: 'a', delta: 'Привет' }, { type: 'b' }])
  })
})
