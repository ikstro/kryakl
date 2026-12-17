// Cloudflare's key as Kryakl keeps it: the account's id and an API token joined, "<account>:<token>".
// Pure, so the pages can check what is pasted before it is posted (cloudflare.ts uses it too).

/** An account's id and token from what the store keeps ("<account>:<token>"); undefined when it is not that. */
export function parseCredential(value: string | undefined): { account: string; token: string } | undefined {
  if (!value) return undefined
  const at = value.indexOf(':')
  if (at < 0) return undefined
  const account = value.slice(0, at).trim()
  const token = value.slice(at + 1).trim()
  return ACCOUNT.test(account) && TOKEN.test(token) ? { account, token } : undefined
}

export const ACCOUNT = /^[a-f0-9]{32}$/
export const TOKEN = /^[A-Za-z0-9_-]{20,200}$/

/** What a page posts as Cloudflare's key: the account's id and the token, joined; '' when either does not look right. */
export function credentialOf(account: string, token: string): string {
  const a = account.trim().toLowerCase()
  const k = token.trim()
  return ACCOUNT.test(a) && TOKEN.test(k) ? `${a}:${k}` : ''
}
