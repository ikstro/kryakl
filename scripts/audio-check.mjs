// A check by ear of dictation's "Other programs' sound" (quieter.ts over
// winaudio.ts), with no dictation: play music, then run
//   node scripts/audio-check.mjs [lower|mute|pause] [seconds]
// The music goes down (or stops) for that long and comes back; the thread's
// own lines are printed, and the journal is shown while it is quiet and gone
// after. Build first (npm run build). Lowers for 3 s by default.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Worker } from 'node:worker_threads'

const mode = process.argv[2] ?? 'lower'
const seconds = Number(process.argv[3] ?? 3)
const journal = path.join(os.tmpdir(), `kryakl-audio-check-${process.pid}.json`)
const worker = new Worker(path.join(import.meta.dirname, '..', 'dist', 'audio-worker.js'), { workerData: { self: process.execPath, journal } })
worker.on('message', m => {
  if (m.type === 'log') console.log(m.text)
  if (m.type === 'ended') setTimeout(() => {
    console.log(`journal after: ${fs.existsSync(journal) ? fs.readFileSync(journal, 'utf8') : 'none'}`)
    void worker.terminate()
  }, 700)
})
worker.on('error', error => console.error('thread failed:', error))
console.log(`${mode} for ${seconds} s`)
worker.postMessage({ type: 'begin', mode })
setTimeout(() => console.log(`journal while quiet: ${fs.existsSync(journal) ? fs.readFileSync(journal, 'utf8') : 'none'}`), 500)
setTimeout(() => worker.postMessage({ type: 'end' }), seconds * 1000)
