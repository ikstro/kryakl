import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { build, context } from 'esbuild'

const watch = process.argv.includes('--watch')

if (!existsSync('vendor/bergamot/bergamot.wasm')) throw new Error('vendor/bergamot is missing: run npm run models')

// VS Code's icon font, used by the card.
mkdirSync('media', { recursive: true })
for (const file of ['codicon.css', 'codicon.ttf']) {
  copyFileSync(`node_modules/@vscode/codicons/dist/${file}`, `media/${file}`)
}

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', sourcemap: true, logLevel: 'info' }

/** When and from what this build was made: shown beside the version, so a run from source says it is today's. */
function buildStamp() {
  const git = args => {
    try {
      return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    } catch {
      return ''
    }
  }
  return { at: new Date().toISOString(), commit: git(['rev-parse', '--short', 'HEAD']), changed: git(['status', '--porcelain']) !== '' }
}

/** @type {import('esbuild').BuildOptions} */
const main = {
  ...node,
  entryPoints: ['src/main.ts'],
  external: ['electron', 'koffi'],
  outfile: 'dist/main.js',
  define: { KRYA_BUILD: JSON.stringify(buildStamp()) },
}

/** @type {import('esbuild').BuildOptions} */
const preload = { ...node, entryPoints: ['src/preload.ts'], external: ['electron'], outfile: 'dist/preload.js', sourcemap: false }

/**
 * onnxruntime-node loads its native binding from beside its own files; the
 * natural voice downloads the binding for this system instead, so the voice
 * process names it in TUTOR_ORT_BINDING.
 * @type {import('esbuild').Plugin}
 */
const downloadedBinding = {
  name: 'downloaded-binding',
  setup(b) {
    b.onLoad({ filter: /onnxruntime-node[\\/]dist[\\/]binding\.js$/ }, async args => {
      const source = await readFile(args.path, 'utf8')
      const contents = source.replace(/require\(`\.\.\/bin\/[^`]+`\)/, "require('node:module').createRequire(__filename)(process.env.TUTOR_ORT_BINDING)")
      if (contents === source) throw new Error('onnxruntime-node: the binding require changed; update esbuild.mjs')
      return { contents, loader: 'js' }
    })
  },
}

/** @type {import('esbuild').BuildOptions} */
const voice = { ...node, entryPoints: ['src/voice-worker.ts'], outfile: 'dist/voice-worker.js', plugins: [downloadedBinding] }

/** @type {import('esbuild').BuildOptions} */
const translator = { ...node, entryPoints: ['src/mt-worker.ts'], outfile: 'dist/mt-worker.js' }

/** The keyboard helper's thread: Windows' keyboard hooks through koffi. */
/** @type {import('esbuild').BuildOptions} */
const keyboard = { ...node, entryPoints: ['src/kbd-worker.ts'], external: ['koffi'], outfile: 'dist/kbd-worker.js' }
/** Its thread for asking whether the field typed in is a password (UI Automation). */
const field = { ...keyboard, entryPoints: ['src/field-worker.ts'], outfile: 'dist/field-worker.js' }
/** One look at the screens for a screenshot: GDI through koffi. */
const shotWorker = { ...keyboard, entryPoints: ['src/shot-worker.ts'], outfile: 'dist/shot-worker.js' }
/** The parts of a window under a screenshot's pointer: UI Automation through koffi. */
const elementsWorker = { ...keyboard, entryPoints: ['src/elements-worker.ts'], outfile: 'dist/elements-worker.js' }
/** The sound of other programs while a phrase is dictated: Core Audio and the media panel through koffi. */
const audioWorker = { ...keyboard, entryPoints: ['src/audio-worker.ts'], outfile: 'dist/audio-worker.js' }

/** @type {import('esbuild').BuildOptions} */
const card = {
  entryPoints: ['src/webview/card.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  outfile: 'media/card.js',
  logLevel: 'info',
}

/** The app window: the notebook, the settings and how to use. */
const appWindow = { ...card, entryPoints: ['src/webview/app.ts'], outfile: 'media/app.js' }

/** Dictate's badge by the pointer. */
const dictation = { ...card, entryPoints: ['src/webview/dictation.ts'], outfile: 'media/dictation.js' }
/** Kryakl's menu on one key, by the text cursor. */
const menuWindow = { ...card, entryPoints: ['src/webview/menu.ts'], outfile: 'media/menu.js' }
/** The translation over the selection. */
const tipWindow = { ...card, entryPoints: ['src/webview/tip.ts'], outfile: 'media/tip.js' }
/** The talk window: the talk with the duck. */
const talkWindow = { ...card, entryPoints: ['src/webview/talk.ts'], outfile: 'media/talk.js' }
/** A screenshot: the frozen screen, the frame and the tools. */
const shotPage = { ...card, entryPoints: ['src/webview/shot.ts'], outfile: 'media/shot.js' }
/** The Screenshots window: the screenshots kept, the one open drawn by the frame's own page. */
const shotsPage = { ...card, entryPoints: ['src/webview/shots.ts'], outfile: 'media/shots.js' }
/** A recording's strip: the recorder and its buttons. */
const recordPage = { ...card, entryPoints: ['src/webview/record.ts'], outfile: 'media/record.js' }
/** The badge's audio thread: the microphone as 16 kHz samples for the engine (an AudioWorklet, loaded by URL). */
const pcmWorklet = { ...card, entryPoints: ['src/webview/pcm-worklet.ts'], outfile: 'media/pcm-worklet.js' }

const all = [main, preload, voice, translator, keyboard, field, shotWorker, elementsWorker, audioWorker, card, appWindow, dictation, menuWindow, tipWindow, talkWindow, shotPage, shotsPage, recordPage, pcmWorklet]
if (watch) {
  const contexts = await Promise.all(all.map(o => context(o)))
  await Promise.all(contexts.map(c => c.watch()))
  console.log('watching…')
} else {
  await Promise.all(all.map(o => build(o)))
}
