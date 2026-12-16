// Every address a page opens must be in main.ts LINKS, or main refuses it and the click does nothing
// (2026-12-16: Models › Groq's "Open Groq's billing" was left out of the list).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = join(__dirname)
const main = readFileSync(join(src, 'main.ts'), 'utf8')
const list = main.slice(main.indexOf('const LINKS = new Set(['), main.indexOf('])', main.indexOf('const LINKS = new Set([')))

describe('links the pages open', () => {
  const pages = readdirSync(join(src, 'webview')).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  const urls = new Set<string>()
  for (const file of pages) {
    const text = readFileSync(join(src, 'webview', file), 'utf8')
    for (const m of text.matchAll(/'(https:\/\/[^'\s]+)'/g)) urls.add(m[1] ?? '')
  }
  it('finds the addresses', () => expect(urls.size).toBeGreaterThan(5))
  for (const url of urls) it(`${url} is allowed`, () => expect(list).toContain(`'${url}'`))
})
