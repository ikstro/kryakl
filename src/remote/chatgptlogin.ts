// "Continue with ChatGPT": the person's own Plus or Pro plan lent to Kryakl (2026-12-23), by
// OpenAI's Sign in with ChatGPT for open-source programs that run on the person's computer
// (developers.openai.com/siwc/token-sharing-open-source, read 2026-12-23). OAuth with PKCE:
// - the browser opens OpenAI's page; its answer comes back to a listener on 127.0.0.1 that
//   lives for this one sign-in; no password or code is ever typed into Kryakl;
// - the first time Kryakl registers (`dynamic_agent_client`) and is given an id of its own for
//   this account, used ever after;
// - the id token is verified (OpenAI's signature, the issuer, the audience, the nonce) before
//   anything is kept, and the permission to spend the plan must be among the scopes given;
// - the access token lives an hour; the refresh token changes at every refresh, so refreshes
//   go one at a time and the new pair is kept before it is used.
// Everything is one record in the encrypted key store (keys.ts 'openai'): never in a page, a
// log, a report or a backup.

import { createHash, createPublicKey, randomBytes, randomUUID, verify, type JsonWebKey } from 'node:crypto'
import * as http from 'node:http'
import type { AddressInfo } from 'node:net'

import { RemoteError } from './groq'

const AUTH = 'https://auth.openai.com'
const AUTHORIZE = `${AUTH}/api/accounts/authorize`
const TOKEN = `${AUTH}/api/accounts/oauth/token`
const DISCOVERY = `${AUTH}/.well-known/openid-configuration`
export const RESOURCE = 'https://api.openai.com/v1'
const REGISTER = 'dynamic_agent_client'
const PLAN = 'chatgpt.tokens.use.direct'
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN}`
const CALLBACK = '/auth/callback'

const SIGN_IN_MS = 5 * 60_000
const REQUEST_MS = 20_000
/** A token this near its end is refreshed first. */
const EARLY_MS = 5 * 60_000
/** A refresh token refused for good: only signing in again helps. Anything else is tried again later. */
const TERMINAL = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'])

/** What is kept; signed out, the host's id and the client's stay for the next sign-in. */
export type Account = {
  host: string
  client?: string
  subject?: string
  email?: string
  idToken?: string
  access?: string
  refresh?: string
  /** When the access token ends (ms since the epoch). */
  until?: number
}

export type LoginFault = 'denied' | 'timeout' | 'offline' | 'noplan' | 'cancelled' | 'other'

export class LoginError extends Error {
  constructor(
    readonly fault: LoginFault,
    message: string,
  ) {
    super(message)
    this.name = 'LoginError'
  }
}

export type LoginOptions = {
  load: () => string | undefined
  save: (record: string) => void
  /** Opens OpenAI's page in the person's own browser. */
  open: (url: string) => void
  /** What the browser's page says once it is over. */
  page: (ok: boolean) => string
  fetch?: typeof fetch
  now?: () => number
  say?: (message: string) => void
}

type Tokens = { access_token?: unknown; refresh_token?: unknown; id_token?: unknown; expires_in?: unknown; scope?: unknown; error?: unknown }
type Discovery = { issuer: string; jwks_uri: string; revocation_endpoint?: string }
type Claims = { iss?: unknown; aud?: unknown; exp?: unknown; nonce?: unknown; sub?: unknown; email?: unknown }

const random = () => randomBytes(32).toString('base64url')

/** The id token's claims once OpenAI's signature, the issuer, the audience, the end and the nonce are right; throws otherwise. */
export function verifiedClaims(token: string, keys: readonly (JsonWebKey & { kid?: string })[], want: { issuer: string; audience: string; nonce: string; now: number }): Claims {
  const [head, body, signature] = token.split('.')
  if (!head || !body || !signature) throw new Error('not a token')
  const header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')) as { alg?: string; kid?: string }
  if (header.alg !== 'RS256' && header.alg !== 'ES256') throw new Error('an unknown signature')
  const jwk = keys.find(k => k.kid === header.kid)
  if (!jwk) throw new Error('an unknown key')
  const key = createPublicKey({ key: jwk, format: 'jwk' })
  if (key.asymmetricKeyType !== (header.alg === 'RS256' ? 'rsa' : 'ec')) throw new Error('a key of another kind')
  const ok = verify('sha256', Buffer.from(`${head}.${body}`), header.alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key, Buffer.from(signature, 'base64url'))
  if (!ok) throw new Error('a wrong signature')
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Claims
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (claims.iss !== want.issuer) throw new Error('another issuer')
  if (!audience.includes(want.audience)) throw new Error('another audience')
  if (claims.nonce !== want.nonce) throw new Error('another sign-in')
  // A minute for a clock that is off.
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < want.now - 60_000) throw new Error('an old token')
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('no account')
  return claims
}

export class ChatGptLogin {
  private readonly request: typeof fetch
  private readonly now: () => number
  private refreshing: Promise<string> | undefined
  private signing: AbortController | undefined

  constructor(private readonly o: LoginOptions) {
    this.request = o.fetch ?? fetch
    this.now = o.now ?? Date.now
  }

  private get account(): Account | undefined {
    try {
      const raw = JSON.parse(this.o.load() ?? '') as Account
      return typeof raw.host === 'string' ? raw : undefined
    } catch {
      return undefined
    }
  }

  get connected(): boolean {
    return !!this.account?.refresh
  }

  /** The account's address, shown so the person can tell which one it is. */
  get email(): string {
    return this.account?.email ?? ''
  }

  /** Signed in before, and OpenAI took that back: the page asks to sign in again. */
  get lapsed(): boolean {
    const a = this.account
    return !!a?.subject && !a.refresh && !!a.idToken
  }

  get busy(): boolean {
    return !!this.signing
  }

  cancel(): void {
    this.signing?.abort()
  }

  /** The whole sign-in, once the person presses the button; throws a LoginError. */
  async signIn(): Promise<void> {
    this.signing?.abort()
    const stop = new AbortController()
    this.signing = stop
    let server: http.Server | undefined
    try {
      const before: Account = this.account ?? { host: `urn:uuid:${randomUUID()}` }
      // Kept before the first sign-in: OpenAI knows this computer's Kryakl by it.
      this.o.save(JSON.stringify(before))
      const state = random()
      const nonce = random()
      const verifier = random()
      const back = await this.listen(state, stop.signal)
      server = back.server
      const redirect = `http://127.0.0.1:${back.port}${CALLBACK}`
      const url = new URL(AUTHORIZE)
      const query: Record<string, string> = {
        response_type: 'code',
        client_id: before.client ?? REGISTER,
        redirect_uri: redirect,
        scope: SCOPE,
        resource: RESOURCE,
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        ext_agent_host_id: before.host,
        ...(before.client ? { ...(before.idToken ? { id_token_hint: before.idToken } : {}), ...(before.email ? { login_hint: before.email } : {}) } : { agent_name_hint: 'Kryakl' }),
      }
      for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
      this.o.open(url.toString())
      const { code, client: given } = await back.answer
      if (before.client && given && given !== before.client) throw new LoginError('other', 'OpenAI answered for another registration.')
      const client = before.client ?? given
      if (!client) throw new LoginError('other', 'OpenAI gave no registration.')
      const tokens = await this.exchange({ grant_type: 'authorization_code', client_id: client, code, code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE })
      const found = await this.discovery()
      const keys = ((await (await this.get(found.jwks_uri)).json()) as { keys?: JsonWebKey[] }).keys ?? []
      if (typeof tokens.id_token !== 'string' || typeof tokens.access_token !== 'string' || typeof tokens.refresh_token !== 'string') throw new LoginError('other', 'OpenAI gave no tokens.')
      const claims = verifiedClaims(tokens.id_token, keys, { issuer: found.issuer, audience: client, nonce, now: this.now() })
      // Signed in without letting Kryakl spend the plan: nothing here would work.
      if (typeof tokens.scope !== 'string' || !tokens.scope.split(' ').includes(PLAN)) throw new LoginError('noplan', 'The plan was not shared.')
      if (stop.signal.aborted) throw new LoginError('cancelled', 'Cancelled.')
      this.o.save(
        JSON.stringify({
          host: before.host,
          client,
          subject: claims.sub as string,
          ...(typeof claims.email === 'string' ? { email: claims.email } : {}),
          idToken: tokens.id_token,
          access: tokens.access_token,
          refresh: tokens.refresh_token,
          until: this.endOf(tokens),
        } satisfies Account),
      )
    } catch (error) {
      if (error instanceof LoginError) throw error
      if (error instanceof RemoteError) throw new LoginError('offline', error.message)
      throw new LoginError('other', error instanceof Error ? error.message : String(error))
    } finally {
      server?.close()
      server?.closeAllConnections()
      if (this.signing === stop) this.signing = undefined
    }
  }

  /** The access token, refreshed when it is near its end; `fresh`: refreshed now, the last one refused. */
  async token(fresh = false): Promise<string> {
    const a = this.account
    if (!a?.refresh) throw new RemoteError('nokey', 'ChatGPT is not connected.', undefined, 'ChatGPT')
    if (this.refreshing) return this.refreshing
    if (!fresh && a.access && (a.until ?? 0) - this.now() > EARLY_MS) return a.access
    this.refreshing = this.refresh(a).finally(() => (this.refreshing = undefined))
    return this.refreshing
  }

  private async refresh(a: Account): Promise<string> {
    let tokens: Tokens
    try {
      tokens = await this.exchange({ grant_type: 'refresh_token', client_id: a.client ?? '', refresh_token: a.refresh ?? '', resource: RESOURCE })
    } catch (error) {
      if (error instanceof LoginError && TERMINAL.has(error.message)) {
        // OpenAI took it back (disconnected in ChatGPT's settings): the tokens go, the page asks to sign in again.
        const { access: _a, refresh: _r, until: _u, ...rest } = this.account ?? a
        this.o.save(JSON.stringify(rest))
        this.o.say?.(`chatgpt: signed out by OpenAI (${error.message})`)
        throw new RemoteError('key', 'ChatGPT asks to sign in again.', undefined, 'ChatGPT')
      }
      if (error instanceof LoginError) throw new RemoteError('server', 'OpenAI did not renew the sign-in.', undefined, 'ChatGPT')
      throw error
    }
    if (typeof tokens.access_token !== 'string') throw new RemoteError('server', 'OpenAI did not renew the sign-in.', undefined, 'ChatGPT')
    const now = this.account
    // Disconnected meanwhile: nothing comes back.
    if (!now?.refresh) throw new RemoteError('nokey', 'ChatGPT is not connected.', undefined, 'ChatGPT')
    this.o.save(
      JSON.stringify({
        ...now,
        access: tokens.access_token,
        until: this.endOf(tokens),
        ...(typeof tokens.refresh_token === 'string' ? { refresh: tokens.refresh_token } : {}),
        ...(typeof tokens.id_token === 'string' ? { idToken: tokens.id_token } : {}),
      } satisfies Account),
    )
    return tokens.access_token
  }

  /** Signs out: gone from this computer at once, then taken back at OpenAI; false when OpenAI could not be told. */
  async signOut(): Promise<boolean> {
    const a = this.account
    if (!a) return true
    this.cancel()
    this.o.save(JSON.stringify({ host: a.host, ...(a.client ? { client: a.client } : {}), ...(a.email ? { email: a.email } : {}) } satisfies Account))
    if (!a.refresh) return true
    try {
      const { revocation_endpoint: revoke } = await this.discovery()
      if (!revoke) return false
      const response = await this.post(revoke, { token: a.refresh, token_type_hint: 'refresh_token', client_id: a.client ?? '' })
      return response.ok
    } catch {
      return false
    }
  }

  private endOf(tokens: Tokens): number {
    return this.now() + (typeof tokens.expires_in === 'number' ? tokens.expires_in : 3600) * 1000
  }

  /** The listener the browser comes back to, on a free port; its answer is OpenAI's code, for this sign-in's `state` alone. */
  private listen(state: string, stop: AbortSignal): Promise<{ server: http.Server; port: number; answer: Promise<{ code: string; client?: string }> }> {
    return new Promise((resolve, reject) => {
      let done: (value: { code: string; client?: string }) => void = () => undefined
      let fail: (error: Error) => void = () => undefined
      const answer = new Promise<{ code: string; client?: string }>((yes, no) => ((done = yes), (fail = no)))
      // Given up before anyone waits for it (the listener itself failed): not an unhandled error.
      answer.catch(() => undefined)
      const server = http.createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1')
        // Another program's request, or an old tab's: no answer for it, and this sign-in goes on.
        if (request.method !== 'GET' || url.pathname !== CALLBACK || url.searchParams.get('state') !== state) {
          response.writeHead(404).end()
          return
        }
        const code = url.searchParams.get('code')
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' })
        response.end(this.o.page(!!code))
        const client = url.searchParams.get('client_id')
        if (code) done({ code, ...(client ? { client } : {}) })
        else fail(new LoginError(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'other', 'OpenAI gave no permission.'))
      })
      const timer = setTimeout(() => fail(new LoginError('timeout', 'Nobody signed in.')), SIGN_IN_MS)
      const cancelled = () => fail(new LoginError('cancelled', 'Cancelled.'))
      stop.addEventListener('abort', cancelled, { once: true })
      server.on('close', () => (clearTimeout(timer), stop.removeEventListener('abort', cancelled)))
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port, answer }))
    })
  }

  private async discovery(): Promise<Discovery> {
    const found = (await (await this.get(DISCOVERY)).json()) as Partial<Discovery>
    // The keys and the sign-out are OpenAI's own, or nothing is trusted.
    const own = (url: unknown): url is string => typeof url === 'string' && /^https:\/\/([a-z0-9-]+\.)*openai\.com(\/|$)/.test(url)
    if (!own(found.issuer) || !own(found.jwks_uri)) throw new Error('OpenAI’s sign-in page is not as expected')
    return { issuer: found.issuer, jwks_uri: found.jwks_uri, ...(own(found.revocation_endpoint) ? { revocation_endpoint: found.revocation_endpoint } : {}) }
  }

  private async exchange(form: Record<string, string>): Promise<Tokens> {
    const response = await this.post(TOKEN, form)
    const data = (await response.json().catch(() => undefined)) as Tokens | undefined
    if (response.ok && data) return data
    const error = data?.error
    const code = typeof error === 'string' ? error : typeof (error as { code?: unknown } | undefined)?.code === 'string' ? (error as { code: string }).code : `status ${response.status}`
    this.o.say?.(`chatgpt: ${form.grant_type} answered ${response.status} (${code})`)
    throw new LoginError('other', code)
  }

  private get(url: string): Promise<Response> {
    return this.reach(url, {})
  }

  private post(url: string, form: Record<string, string>): Promise<Response> {
    return this.reach(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() })
  }

  private async reach(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.request(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(REQUEST_MS) })
    } catch {
      throw new RemoteError('offline', 'No connection to OpenAI.', undefined, 'ChatGPT')
    }
  }
}
