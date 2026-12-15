// Files put in place by hand: for a person whose network does not reach the
// site a download comes from (2026-12-15: GitHub's file servers from Russia),
// who downloads them some other way (a VPN, another computer, a friend) and
// picks them here. Each file is known by its size and SHA-256, so whatever
// it was saved as, packed (.gz, as the voice's release holds it) or not, or
// inside a .zip, it is recognised, checked and copied where Kryakl keeps it.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { sha256Of } from './download'
import { gunzipChecked } from './voicestore'

/** A file Kryakl can take by hand: what is downloaded (`bytes`, packed when `gz`) and what lands at `target` (`size`, `sha256`). */
export type ManualItem = { name: string; url: string; bytes: number; size: number; sha256: string; gz: boolean; target: string }

/** What came of the files picked, by their own names. */
export type PlaceResult = { placed: string[]; unknown: string[]; broken: string[] }

const sizeOf = (file: string) => {
  try {
    return fs.statSync(file).size
  } catch {
    return -1
  }
}

/** Every file under a folder. */
function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : []))
}

/** Copies a checked file into place through `<target>.part`. */
function copyInto(file: string, target: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(file, `${target}.part`)
  fs.renameSync(`${target}.part`, target)
}

/** One file picked: `placed` when it is one of `items` and now in place, `broken` when it has one's size but not its content. */
async function placeOne(items: ManualItem[], file: string): Promise<'placed' | 'unknown' | 'broken'> {
  const size = sizeOf(file)
  if (size < 0) return 'unknown'
  let broken = false
  const packed = items.filter(i => i.gz && i.bytes === size)
  for (const item of packed) {
    fs.mkdirSync(path.dirname(item.target), { recursive: true })
    if (await gunzipChecked(file, item.target, item)) return 'placed'
    broken = true
  }
  const plain = items.filter(i => i.size === size)
  if (plain.length) {
    const sha = await sha256Of(file)
    const item = plain.find(i => i.sha256 === sha)
    if (item) {
      if (path.resolve(file) !== path.resolve(item.target)) copyInto(file, item.target)
      return 'placed'
    }
    broken = true
  }
  return broken ? 'broken' : 'unknown'
}

/**
 * Puts the files picked where they belong. A .zip is unpacked first (by
 * `unzip`, Windows' tar in the app) into a folder of its own that goes after,
 * and a folder picked is looked through.
 */
export async function placeFiles(items: ManualItem[], picked: string[], unzip?: (zip: string, dir: string) => Promise<void>): Promise<PlaceResult> {
  const result: PlaceResult = { placed: [], unknown: [], broken: [] }
  for (const chosen of picked) {
    let stat: fs.Stats
    try {
      stat = fs.statSync(chosen)
    } catch {
      result.unknown.push(path.basename(chosen))
      continue
    }
    if (stat.isDirectory()) {
      const inner = await placeFiles(items, filesUnder(chosen), unzip)
      result.placed.push(...inner.placed)
      result.unknown.push(...inner.unknown)
      result.broken.push(...inner.broken)
      continue
    }
    if (unzip && /\.zip$/i.test(chosen) && !items.some(i => i.bytes === stat.size || i.size === stat.size)) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kryakl-manual-'))
      try {
        await unzip(chosen, dir)
        const inner = await placeFiles(items, filesUnder(dir))
        result.placed.push(...inner.placed)
        result.unknown.push(...inner.unknown)
        result.broken.push(...inner.broken)
      } catch {
        result.unknown.push(path.basename(chosen))
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
      continue
    }
    result[await placeOne(items, chosen)].push(path.basename(chosen))
  }
  return result
}

/** The addresses of the files still missing, one a line, to download elsewhere or send to someone who can. */
export function linksText(items: { name: string; url: string; here: boolean }[]): string {
  return items
    .filter(i => !i.here)
    .map(i => `${i.name}\n${i.url}`)
    .join('\n\n')
}
