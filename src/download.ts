import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { Readable, Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { failureText, type DownloadFailure } from './downloadfailure'

/** A download that failed, with the site and the reason a page can show. */
export class DownloadError extends Error {
  constructor(
    readonly failure: DownloadFailure,
    message = failureText(failure),
  ) {
    super(message)
  }
}

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** Why a download failed: a DownloadError's own reason, anything else taken for a site that could not be reached. */
export function failureOf(error: unknown, url: string): DownloadFailure {
  return error instanceof DownloadError ? error.failure : { host: hostOf(url), why: 'unreachable' }
}

/** A file's body from `from` on (0: the whole of it). */
export type Opener = (url: string, from?: number) => Promise<AsyncIterable<Uint8Array>>

const messageOf = (error: unknown) => {
  const cause = (error as { cause?: { code?: string; message?: string } })?.cause
  return cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : String(error))
}

/**
 * A file's body from the web, from byte `from` on; the download is given up
 * when it stalls for a minute. A server that ignores the range sends the
 * whole file, whose first `from` bytes are skipped here, so the body always
 * starts at `from`. Failures are DownloadErrors naming the site that failed
 * (the one redirected to, where the file itself comes from).
 */
export async function openStream(url: string, from = 0, stallMs = 60_000): Promise<AsyncIterable<Uint8Array>> {
  const controller = new AbortController()
  let timer = setTimeout(() => controller.abort(), stallMs)
  const why = () => (controller.signal.aborted ? 'stalled' : 'unreachable')
  let res: Response
  try {
    res = await fetch(url, { signal: controller.signal, headers: from > 0 ? { Range: `bytes=${from}-` } : {} })
  } catch (error) {
    clearTimeout(timer)
    throw new DownloadError({ host: hostOf(url), why: why() }, `${hostOf(url)}: ${why() === 'stalled' ? 'no answer for a minute' : messageOf(error)}`)
  }
  const host = hostOf(res.url || url)
  if (!res.ok || !res.body) {
    clearTimeout(timer)
    throw new DownloadError({ host, why: 'http', status: res.status })
  }
  const body = res.body as unknown as AsyncIterable<Uint8Array>
  let skip = from > 0 && res.status !== 206 ? from : 0
  return (async function* () {
    try {
      for await (const chunk of body) {
        clearTimeout(timer)
        timer = setTimeout(() => controller.abort(), stallMs)
        if (skip >= chunk.length) {
          skip -= chunk.length
          continue
        }
        yield skip ? chunk.subarray(skip) : chunk
        skip = 0
      }
    } catch (error) {
      throw new DownloadError({ host, why: why() }, `${host}: ${why() === 'stalled' ? 'nothing came for a minute' : messageOf(error)}`)
    } finally {
      clearTimeout(timer)
    }
  })()
}

/** How a download tries again: the waits between tries (one more try than waits). */
export type Retry = { waits?: readonly number[]; sleep?: (ms: number) => Promise<void> }

/** Four more tries after the first, further apart each time. */
export const WAITS: readonly number[] = [3_000, 10_000, 30_000, 60_000]

const sizeOf = (file: string) => {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

/**
 * Writes each chunk to the disk before the next one is asked for, so a
 * download cut off keeps every byte that came (a write stream's buffer is
 * thrown away when the stream fails).
 */
function appendTo(file: string, append: boolean): Writable {
  let fd: number | undefined
  return new Writable({
    write(chunk: Buffer, _encoding, callback) {
      try {
        fd ??= fs.openSync(file, append ? 'a' : 'w')
        fs.writeSync(fd, chunk)
        callback()
      } catch (error) {
        callback(error as Error)
      }
    },
    final(callback) {
      // Nothing came: the file is still made, empty, as a write stream would.
      if (fd === undefined) fd = fs.openSync(file, append ? 'a' : 'w')
      callback()
    },
    destroy(error, callback) {
      if (fd !== undefined) fs.closeSync(fd)
      fd = undefined
      callback(error)
    },
  })
}

/**
 * Downloads `url` into `part` until it holds `size` bytes. What came stays
 * in `part`: a try that breaks goes on from there, after a wait, and so does
 * the next download after a failure (Try again, or the next start). Gives up
 * on an error no wait cures, after the last wait, or after two tries in a
 * row that brought nothing (a site that does not answer at all).
 */
export async function fetchPart(url: string, part: string, size: number, onBytes: (got: number) => void, open: Opener = openStream, retry: Retry = {}): Promise<void> {
  const waits = retry.waits ?? WAITS
  const sleep = retry.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  let empty = 0
  for (let attempt = 0; ; attempt++) {
    let have = sizeOf(part)
    if (have > size) {
      fs.rmSync(part, { force: true })
      have = 0
    }
    if (have === size) return
    onBytes(have)
    let got = have
    try {
      await pipeline(
        Readable.from(await open(url, have)),
        new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            got += chunk.length
            onBytes(got)
            callback(null, chunk)
          },
        }),
        appendTo(part, have > 0),
      )
      // A body that ended cleanly is all the server meant to send (a connection cut is an error,
      // and that is tried again): one of another size is found by the size check after.
      return
    } catch (error) {
      const failure = failureOf(error, url)
      // A range past the end: what is here is not this file's start.
      if (failure.why === 'http' && failure.status === 416) fs.rmSync(part, { force: true })
      const status = failure.status ?? 0
      const curable = failure.why === 'stalled' || failure.why === 'unreachable' || (failure.why === 'http' && (status === 408 || status === 416 || status === 429 || status >= 500))
      empty = got > have ? 0 : empty + 1
      if (!curable || attempt >= waits.length || empty >= 2) throw error instanceof DownloadError ? error : new DownloadError(failure, `${failure.host}: ${messageOf(error)}`)
      await sleep(waits[attempt] ?? 0)
    }
  }
}

/** A file's SHA-256, read from the disk. */
export async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** A download known in advance by its size and SHA-256. */
export type Pinned = { url: string; size: number; sha256: string }

/**
 * Downloads a pinned file into `target` through `<target>.part` (kept between
 * tries, so a download goes on where it stopped), renamed only once its size
 * and hash are right; `name` says what did not arrive whole.
 */
export async function fetchPinned(file: Pinned, target: string, name: string, onBytes: (got: number) => void, open: Opener = openStream, retry: Retry = {}): Promise<void> {
  const part = `${target}.part`
  await fetchPart(file.url, part, file.size, onBytes, open, retry)
  if (sizeOf(part) !== file.size || (await sha256Of(part)) !== file.sha256) {
    fs.rmSync(part, { force: true })
    throw new DownloadError({ host: hostOf(file.url), why: 'broken' }, `${name} did not arrive whole`)
  }
  fs.renameSync(part, target)
}

/** Unpacks a zip into `dir` with Windows' own tar, which reads zip files. */
export function unzip(zip: string, dir: string): Promise<void> {
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  fs.mkdirSync(dir, { recursive: true })
  return new Promise((resolve, reject) =>
    execFile(tar, ['-xf', zip, '-C', dir], { windowsHide: true }, (error, _stdout, stderr) =>
      error ? reject(new Error(`Could not unpack ${path.basename(zip)}: ${String(stderr).trim() || error.message}`)) : resolve(),
    ),
  )
}
