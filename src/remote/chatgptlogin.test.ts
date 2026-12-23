import { generateKeyPairSync, sign, type JsonWebKey } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

import { ChatGptLogin, verifiedClaims, type Account } from './chatgptlogin'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const JWK = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' } as JsonWebKey & { kid: string }
const ISSUER = 'https://auth.openai.com'
const NOW = 1_800_000_000_000
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
function idToken(claims: object, key = privateKey, alg = 'RS256') {
  const head = `${b64({ alg, kid: 'k1' })}.${b64({ iss: ISSUER, aud: 'oaiapp_1', exp: NOW / 1000 + 600, sub: 'user', email: 'person@example.com', ...claims })}`
  return `${head}.${sign('sha256', Buffer.from(head), key).toString('base64url')}`
}
const SCOPE = 'openid chatgpt.tokens.use.direct'

type Play = { back?: Record<string, string>; scope?: string; claims?: object; token?: () => Response; account?: Account }

/** OpenAI's side: the browser that signs in and comes back, the token's answer, the keys. */
function made(play: Play = {}) {
  let kept = play.account ? JSON.stringify(play.account) : undefined
  let nonce = ''
  const urls: URL[] = []
  const forms: URLSearchParams[] = []
  const pages: string[] = []
  const said: string[] = []
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/openid-configuration')) return new Response(JSON.stringify({ issuer: ISSUER, jwks_uri: `${ISSUER}/keys`, revocation_endpoint: `${ISSUER}/revoke` }))
    if (url.endsWith('/keys')) return new Response(JSON.stringify({ keys: [JWK] }))
    forms.push(new URLSearchParams(init.body as string))
    if (url.endsWith('/revoke')) return new Response('')
    return play.token?.() ?? new Response(JSON.stringify({ access_token: 'access', refresh_token: `refresh${forms.length}`, id_token: idToken({ nonce, ...play.claims }), expires_in: 3600, scope: play.scope ?? SCOPE }))
  })
  const login = new ChatGptLogin({
    load: () => kept,
    save: record => (kept = record),
    open: address => {
      const url = new URL(address)
      urls.push(url)
      nonce = url.searchParams.get('nonce')!
      const back = new URL(url.searchParams.get('redirect_uri')!)
      for (const [k, v] of Object.entries({ state: url.searchParams.get('state')!, ...(play.back ?? { code: 'c', client_id: 'oaiapp_1' }) })) back.searchParams.set(k, v)
      void fetch(back).then(async r => pages.push(`${r.status} ${await r.text()}`), () => undefined)
    },
    page: ok => (ok ? 'done' : 'not done'),
    fetch: request as unknown as typeof fetch,
    now: () => NOW,
    say: m => said.push(m),
  })
  return { login, urls, forms, pages, said, kept: () => JSON.parse(kept ?? '{}') as Account }
}

const signedIn: Account = { host: 'urn:uuid:1', client: 'oaiapp_1', subject: 'user', idToken: 'x', access: 'a', refresh: 'r', until: NOW + 3600_000 }

describe('Continue with ChatGPT', () => {
  it('registers the first time, verifies the token and keeps the account', async () => {
    const m = made()
    await m.login.signIn()
    const q = m.urls[0]!.searchParams
    expect(q.get('client_id')).toBe('dynamic_agent_client')
    expect(q.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(m.forms[0]!.get('client_id')).toBe('oaiapp_1')
    expect(m.forms[0]!.get('code_verifier')).toBeTruthy()
    expect(m.kept()).toMatchObject({ client: 'oaiapp_1', email: 'person@example.com', refresh: 'refresh1' })
    expect(m.login.connected).toBe(true)
    expect(m.login.busy).toBe(false)
    await vi.waitFor(() => expect(m.pages).toEqual(['200 done']))
  })
  it('uses the same registration the next time', async () => {
    const m = made({ account: { host: 'urn:uuid:1', client: 'oaiapp_1', email: 'person@example.com' }, back: { code: 'c' } })
    await m.login.signIn()
    expect(m.urls[0]!.searchParams.get('client_id')).toBe('oaiapp_1')
    expect(m.urls[0]!.searchParams.has('agent_name_hint')).toBe(false)
  })
  it.each([
    ['denied', { back: { error: 'access_denied' } }],
    ['noplan', { scope: 'openid' }],
    ['other', { claims: { nonce: 'another' } }],
    ['other', { claims: { aud: 'someone' } }],
  ])('keeps nothing when it is %s', async (fault, play) => {
    const m = made(play as Play)
    await expect(m.login.signIn()).rejects.toMatchObject({ fault })
    expect(m.login.connected).toBe(false)
  })
  it('takes no answer meant for another sign-in, and can be given up', async () => {
    const m = made({ back: { state: 'wrong', code: 'c' } })
    const signing = m.login.signIn()
    await vi.waitFor(() => expect(m.pages[0]).toMatch(/^404/))
    m.login.cancel()
    await expect(signing).rejects.toMatchObject({ fault: 'cancelled' })
  })
  it('refuses a token signed by someone else, or old', () => {
    const want = { issuer: ISSUER, audience: 'oaiapp_1', nonce: 'n', now: NOW }
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    expect(verifiedClaims(idToken({ nonce: 'n' }), [JWK], want).sub).toBe('user')
    expect(() => verifiedClaims(idToken({ nonce: 'n' }, other), [JWK], want)).toThrow('signature')
    expect(() => verifiedClaims(idToken({ nonce: 'n' }, privateKey, 'none'), [JWK], want)).toThrow('signature')
    expect(() => verifiedClaims(idToken({ nonce: 'n', exp: NOW / 1000 - 600 }), [JWK], want)).toThrow('old')
  })
})

describe('the plan’s token', () => {
  it('is used while it lasts, and renewed once for everyone who waits', async () => {
    const fresh = made({ account: signedIn })
    expect(await fresh.login.token()).toBe('a')
    const old = made({ account: { ...signedIn, until: NOW } })
    expect(await Promise.all([old.login.token(), old.login.token()])).toEqual(['access', 'access'])
    expect(old.forms).toHaveLength(1)
    expect(old.kept().refresh).toBe('refresh1')
  })
  it('asks to sign in again when OpenAI took it back, not when OpenAI is down', async () => {
    const down = made({ account: { ...signedIn, until: NOW }, token: () => new Response('{}', { status: 503 }) })
    await expect(down.login.token()).rejects.toMatchObject({ fault: 'server' })
    expect(down.login.connected).toBe(true)
    const gone = made({ account: { ...signedIn, until: NOW }, token: () => new Response('{"error":"invalid_grant"}', { status: 400 }) })
    await expect(gone.login.token()).rejects.toMatchObject({ fault: 'key' })
    expect([gone.login.connected, gone.login.lapsed]).toEqual([false, true])
    expect(gone.said.join()).not.toContain('refresh1')
  })
  it('goes from here and from OpenAI at a disconnect', async () => {
    const m = made({ account: signedIn })
    expect(await m.login.signOut()).toBe(true)
    expect(m.forms[0]!.get('token')).toBe('r')
    expect(m.kept()).toEqual({ host: 'urn:uuid:1', client: 'oaiapp_1' })
    expect([m.login.connected, m.login.lapsed]).toEqual([false, false])
  })
})
