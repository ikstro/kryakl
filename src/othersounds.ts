// The sound of other programs while a phrase is dictated, from the main
// process's side: the thread (audio-worker.ts) is started at the first phrase
// that needs it, or at the start when an earlier run left a program lowered,
// and is told when a phrase begins and ends. Kryakl's own sound is never touched.

import * as fs from 'node:fs'
import { Worker } from 'node:worker_threads'

import type { QuietMode } from './quieter'

export type OtherSoundsOptions = {
  /** dist/audio-worker.js, outside the app's archive. */
  script: string
  /** %APPDATA%\Kryakl\quieted.json: what is lowered now, for a run that stops before giving it back. */
  journal: string
  /** Kryakl's own program (process.execPath). */
  self: string
  log: (text: string) => void
}

/** How long quitting waits for the sound to come back. */
const QUIT_WAIT_MS = 800

export class OtherSounds {
  private worker: Worker | undefined
  private on = false
  private waiting: (() => void)[] = []

  constructor(private readonly o: OtherSoundsOptions) {}

  /** Whether other programs are kept down now. */
  get quiet(): boolean {
    return this.on
  }

  /** A phrase records (`mode`) or does not (undefined): the others go down or come back. */
  want(mode: QuietMode | undefined): void {
    if (!!mode === this.on) return
    this.on = !!mode
    if (mode) this.post({ type: 'begin', mode })
    else this.post({ type: 'end' })
  }

  /** At the start: a program left lowered by a run that stopped mid-phrase is given back. */
  heal(): void {
    if (fs.existsSync(this.o.journal)) this.post({ type: 'adopt' })
  }

  /** Kryakl quits: everything back at once, waited for briefly. */
  async quit(): Promise<void> {
    if (!this.worker) return
    if (this.on) {
      this.on = false
      const back = new Promise<void>(resolve => this.waiting.push(resolve))
      this.post({ type: 'end', now: true })
      await Promise.race([back, new Promise(resolve => setTimeout(resolve, QUIT_WAIT_MS))])
    }
    this.dispose()
  }

  dispose(): void {
    void this.worker?.terminate()
    this.worker = undefined
  }

  private post(message: object): void {
    const worker = this.workerOf()
    worker?.postMessage(message)
  }

  private workerOf(): Worker | undefined {
    if (this.worker) return this.worker
    try {
      const worker = new Worker(this.o.script, { workerData: { self: this.o.self, journal: this.o.journal } })
      worker.on('message', (m: { type: 'log'; text: string } | { type: 'ended' }) => {
        if (m.type === 'log') this.o.log(m.text)
        else for (const done of this.waiting.splice(0)) done()
      })
      worker.on('error', error => {
        this.o.log(`audio: the thread failed (${error.message})`)
        this.worker = undefined
        this.on = false
        for (const done of this.waiting.splice(0)) done()
      })
      this.worker = worker
      return worker
    } catch (error) {
      this.o.log(`audio: the thread could not start (${(error as Error).message})`)
      return undefined
    }
  }
}
