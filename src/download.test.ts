import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { DownloadError, fetchPinned, type Opener } from './download'

const body = Buffer.from('a pinned file'.repeat(50))
const pinned = { url: 'https://x/file', size: body.length, sha256: createHash('sha256').update(body).digest('hex') }

/** A server that honours the range asked for; `breakAt` cuts the first `breaks` connections there. */
function serve(data: Buffer, breakAt?: number, breaks = Infinity, froms: number[] = []): Opener {
  let cut = 0
  return async (_url, from = 0) => {
    froms.push(from)
    const breaking = breakAt !== undefined && cut++ < breaks
    return (async function* () {
      for (let i = from; i < data.length; i += 100) {
        if (breaking && i >= breakAt) throw new DownloadError({ host: 'x', why: 'unreachable' }, 'the connection dropped')
        yield new Uint8Array(data.subarray(i, i + 100))
      }
    })()
  }
}

const noWait = { sleep: async () => undefined }

describe('fetchPinned', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true })))
  const target = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-'))
    dirs.push(dir)
    return path.join(dir, 'file.bin')
  }

  it('keeps a file that arrived whole, counting its bytes', async () => {
    const file = target()
    const counts: number[] = []
    await fetchPinned(pinned, file, 'The file', got => counts.push(got), serve(body))
    expect(fs.readFileSync(file)).toEqual(body)
    expect(counts.at(-1)).toBe(body.length)
    expect(fs.existsSync(`${file}.part`)).toBe(false)
  })

  it('leaves nothing of a file of another content', async () => {
    const file = target()
    const other = Buffer.alloc(body.length, 'x')
    const error = (await fetchPinned(pinned, file, 'The file', () => undefined, serve(other), noWait).catch((e: unknown) => e)) as DownloadError
    expect(error.message).toBe('The file did not arrive whole')
    expect(error.failure.why).toBe('broken')
    await expect(fetchPinned({ ...pinned, sha256: '0'.repeat(64) }, file, 'The file', () => undefined, serve(body), noWait)).rejects.toThrow('did not arrive whole')
    expect(fs.readdirSync(path.dirname(file))).toEqual([])
  })

  it('goes on from where a download was cut off, by itself', async () => {
    const file = target()
    const froms: number[] = []
    await fetchPinned(pinned, file, 'The file', () => undefined, serve(body, 300, 1, froms), noWait)
    expect(fs.readFileSync(file)).toEqual(body)
    expect(froms).toEqual([0, 300])
  })

  it('keeps what came when it gives up, and the next download goes on from there', async () => {
    const file = target()
    const froms: number[] = []
    // Every try is cut at the same place: no progress twice in a row gives up.
    await expect(fetchPinned(pinned, file, 'The file', () => undefined, serve(body, 300, Infinity, froms), noWait)).rejects.toThrow('the connection dropped')
    expect(froms).toEqual([0, 300, 300])
    expect(fs.statSync(`${file}.part`).size).toBe(300)
    froms.length = 0
    await fetchPinned(pinned, file, 'The file', () => undefined, serve(body, undefined, 0, froms), noWait)
    expect(froms).toEqual([300])
    expect(fs.readFileSync(file)).toEqual(body)
  })

  it('says the site and why it failed', async () => {
    const file = target()
    const refused: Opener = async () => {
      throw new DownloadError({ host: 'github.com', why: 'http', status: 404 })
    }
    const error = (await fetchPinned(pinned, file, 'The file', () => undefined, refused, noWait).catch((e: unknown) => e)) as DownloadError
    expect(error.failure).toEqual({ host: 'github.com', why: 'http', status: 404 })
  })

  it('tries again after a wait while a site does not answer', async () => {
    const file = target()
    const waits: number[] = []
    let tries = 0
    const flaky: Opener = async (url, from) => {
      if (tries++ < 2) throw new DownloadError({ host: 'x', why: 'stalled' })
      return serve(body)(url, from)
    }
    // Two tries in a row with nothing give up, unless what came between moved on: here the third try brings the file.
    await expect(fetchPinned(pinned, file, 'The file', () => undefined, flaky, { sleep: async ms => void waits.push(ms) })).rejects.toThrow()
    expect(waits).toEqual([3000])
  })
})
