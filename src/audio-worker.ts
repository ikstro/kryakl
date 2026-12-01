// A thread for the sound of other programs while a phrase is dictated
// (quieter.ts over winaudio.ts): the audio service answers in milliseconds, but
// the main process never waits on it. Told by othersounds.ts:
//   {type: 'begin', mode}      lower, mute or pause what plays now
//   {type: 'end', now?}        give it back (softly; `now` at once, Kryakl quits)
//   {type: 'adopt'}            the journal an earlier run left: give back what it lowered
// It answers {type: 'log', text} and, after `end`, {type: 'ended'}. The journal
// (workerData.journal) is written before anything is lowered and removed once
// everything is back, so a Kryakl that stops mid-phrase gives the sound back at
// its next start.

import * as fs from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'

import { Quieter, RESCAN_MS, STEP_MS, parseKept, type Kept, type QuietMode } from './quieter'
import { createMixer } from './winaudio'

const { self, journal } = workerData as { self: string; journal: string }

const say = (text: string) => parentPort?.postMessage({ type: 'log', text })

function save(kept: Kept[]): void {
  try {
    if (!kept.length) return fs.rmSync(journal, { force: true })
    const part = `${journal}.tmp`
    fs.writeFileSync(part, JSON.stringify({ kept }))
    fs.renameSync(part, journal)
  } catch (error) {
    say(`audio: the journal could not be written (${(error as Error).message})`)
  }
}

const quieter = new Quieter(createMixer(), { self, now: Date.now, save, log: say })
let clock: NodeJS.Timeout | undefined
let looking: NodeJS.Timeout | undefined

/** The fades' clock, while anything moves. */
function run(): void {
  if (clock || !quieter.moving) return
  clock = setInterval(() => {
    if (quieter.tick()) return
    clearInterval(clock)
    clock = undefined
  }, STEP_MS)
}

// Not one at a time: a phrase's end must not wait while its start pauses the players (quieter.ts takes either order).
parentPort?.on('message', (message: { type: 'begin'; mode: QuietMode } | { type: 'end'; now?: boolean } | { type: 'adopt' }) => {
  void (async () => {
    try {
      if (message.type === 'begin') {
        // The volumes start moving at once; the players are paused meanwhile.
        const begun = quieter.begin(message.mode)
        run()
        await begun
        clearInterval(looking)
        looking = quieter.quiet
          ? setInterval(() => {
              quieter.rescan()
              run()
            }, RESCAN_MS)
          : undefined
      } else if (message.type === 'end') {
        clearInterval(looking)
        looking = undefined
        const ended = quieter.end(message.now)
        run()
        await ended
        parentPort?.postMessage({ type: 'ended' })
      } else {
        let text = ''
        try {
          text = fs.readFileSync(journal, 'utf8')
        } catch {
          return
        }
        quieter.adopt(parseKept(text))
      }
    } catch (error) {
      say(`audio: ${message.type} failed (${(error as Error).message})`)
      if (message.type === 'end') parentPort?.postMessage({ type: 'ended' })
    }
    run()
  })()
})
