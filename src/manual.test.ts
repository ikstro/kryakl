import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, test } from 'vitest'

import { linksText, placeFiles, type ManualItem } from './manual'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-'))
  dirs.push(d)
  return d
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

function items(home: string) {
  const voice = Buffer.from('voice model '.repeat(200))
  const gz = gzipSync(voice)
  const a = Buffer.from('a'.repeat(64))
  const b = Buffer.from('b'.repeat(64))
  const list: ManualItem[] = [
    { name: 'kokoro.onnx.gz', url: 'https://x/kokoro.onnx.gz', bytes: gz.length, size: voice.length, sha256: sha(voice), gz: true, target: path.join(home, 'voice', 'kokoro.onnx') },
    // Two files of one size, told apart by their checksum.
    { name: 'a.bin', url: 'https://x/a.bin', bytes: 64, size: 64, sha256: sha(a), gz: false, target: path.join(home, 'models', 'ru', 'aaa-a.bin') },
    { name: 'b.bin', url: 'https://x/b.bin', bytes: 64, size: 64, sha256: sha(b), gz: false, target: path.join(home, 'models', 'ru', 'bbb-b.bin') },
  ]
  return { list, voice, gz, a, b }
}

describe('files put in place by hand', () => {
  test('a packed file, and files of one size, whatever they were saved as', async () => {
    const home = temp()
    const picked = temp()
    const { list, voice, gz, a, b } = items(home)
    fs.writeFileSync(path.join(picked, 'download (1).gz'), gz)
    fs.writeFileSync(path.join(picked, '7f3e.bin'), b)
    fs.writeFileSync(path.join(picked, 'a.bin'), a)
    const result = await placeFiles(list, ['download (1).gz', '7f3e.bin', 'a.bin'].map(n => path.join(picked, n)))
    expect(result).toEqual({ placed: ['download (1).gz', '7f3e.bin', 'a.bin'], unknown: [], broken: [] })
    expect(fs.readFileSync(list[0]!.target)).toEqual(voice)
    expect(fs.readFileSync(list[1]!.target)).toEqual(a)
    expect(fs.readFileSync(list[2]!.target)).toEqual(b)
  })

  test('the voice unpacked by someone else is taken as it is', async () => {
    const home = temp()
    const picked = temp()
    const { list, voice } = items(home)
    fs.writeFileSync(path.join(picked, 'kokoro.onnx'), voice)
    expect((await placeFiles(list, [path.join(picked, 'kokoro.onnx')])).placed).toEqual(['kokoro.onnx'])
    expect(fs.readFileSync(list[0]!.target)).toEqual(voice)
  })

  test('a folder picked is looked through; other files and damaged ones are named', async () => {
    const home = temp()
    const picked = temp()
    const { list, a } = items(home)
    fs.mkdirSync(path.join(picked, 'inner'))
    fs.writeFileSync(path.join(picked, 'inner', 'a.bin'), a)
    fs.writeFileSync(path.join(picked, 'photo.jpg'), 'not ours')
    fs.writeFileSync(path.join(picked, 'b.bin'), Buffer.alloc(64, 'z'))
    const result = await placeFiles(list, [picked])
    expect(result.placed).toEqual(['a.bin'])
    expect(result.broken).toEqual(['b.bin'])
    expect(result.unknown).toEqual(['photo.jpg'])
    expect(fs.existsSync(list[2]!.target)).toBe(false)
  })

  test('a .zip is unpacked first and its files put in place', async () => {
    const home = temp()
    const picked = temp()
    const { list, a } = items(home)
    const zip = path.join(picked, 'voice.zip')
    fs.writeFileSync(zip, 'zip')
    const unzip = async (_zip: string, dir: string) => fs.writeFileSync(path.join(dir, 'a.bin'), a)
    expect((await placeFiles(list, [zip], unzip)).placed).toEqual(['a.bin'])
    expect(fs.readFileSync(list[1]!.target)).toEqual(a)
  })

  test('the links of what is still missing, to send to someone', () => {
    expect(linksText([{ name: 'a.bin', url: 'https://x/a', here: true }, { name: 'b.bin', url: 'https://x/b', here: false }])).toBe('b.bin\nhttps://x/b')
  })
})
