// What each of Kryakl's pages may ask the main process for. Every page shares one
// preload (window.tutorHost), so main asks who sent a message before acting on
// it: the card, the dictation badge and the talk window show
// text from outside (a copied text, the screen, a model's answer); were one of
// them ever made to run a script, it still could not install, remove, open or
// export anything, nor reach the speech engine beyond dictating.

import * as path from 'node:path'

import type { HostCall, ToHost } from './protocol'

export type Page = 'app' | 'card' | 'dictation' | 'talk' | 'menu' | 'tip' | 'shot' | 'shots' | 'record' | 'other'

const PAGES: Record<string, Page> = {
  'app.html': 'app',
  'card.html': 'card',
  'dictation.html': 'dictation',
  'talk.html': 'talk',
  'menu.html': 'menu',
  'tip.html': 'tip',
  'shot.html': 'shot',
  'shots.html': 'shots',
  'record.html': 'record',
}

/** The page a window shows, by its file (media/<page>.html, with or without a query); 'other' for anything else. */
export function pageOf(url: string): Page {
  try {
    const u = new URL(url)
    return u.protocol === 'file:' ? (PAGES[path.posix.basename(u.pathname)] ?? 'other') : 'other'
  } catch {
    return 'other'
  }
}

/** Who may ask for the microphone or the screen: the pages that use them, and never one that shows text from outside without needing them. */
const MEDIA_PAGES: ReadonlySet<Page> = new Set<Page>(['app', 'dictation', 'talk', 'record'])

export function mediaAllowed(page: Page): boolean {
  return MEDIA_PAGES.has(page)
}

/** Messages only the app window sends: they install, remove, reset, open or export. */
const APP_ONLY: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>([
  'clearDictation',
  'captureDictation',
  'forgetCapture',
  'clearCaptures',
  'clearTranslations',
  'forgetPhrase',
  'forgetTranslation',
  'clearMistakes',
  'forgetMistake',
  'unlearn',
  'forgetLearned',
  'exportBackup',
  'importBackup',
  'resetSettings',
  'checkVersion',
  'resetKeys',
  // The person's own keys, and what goes to Groq with them: the app window's Models › Groq alone.
  'saveKey',
  'removeKey',
  'checkKey',
  'useGroq',
  'remote',
  'subscriptions',
  'chatgpt',
  'installSpeech',
  'prepareTranslator',
  'prepareDictionary',
  'translationLevel',
  'useModel',
  'useRecommended',
  'testSpeech',
  'downloadSpeechModel',
  'moveToKryakl',
  'removeStored',
  'chromeCheck',
  'cleanUp',
  'removeSpare',
  'restartSpeech',
  'showInFolder',
  'openPath',
  'recordFolder',
  'openShots',
  'removeWord',
  'exportWords',
  'copyWords',
  'openLink',
  'micRecording',
  'transcriptShown',
  'talkOpen',
  'reportProblem',
  'openLogs',
  // The keyboard thread keeps every key from Windows while a key field waits: only the settings may ask.
  'recordKeys',
])

/** Messages only the talk window sends: the talk itself, its history and its own window. */
const TALK_ONLY: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>([
  'talkStart',
  'talkSay',
  'talkInterrupt',
  'talkClear',
  'talkListen',
  'talkReady',
  'talkPin',
  'talkWindow',
  'talkContinue',
  'talkDelete',
  'talksClear',
])

/** Messages only the menu on one key sends, and the only ones it may: it is drawn over any program, so it asks for nothing but its own items. */
const MENU_ONLY: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>(['menuReady', 'menuHeight', 'menuHover', 'menuPick'])

/** Messages only the translation over the selection sends, and the only ones it may: it shows text from any program, and only says it is ready and how big it is. */
const TIP_ONLY: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>(['tipReady', 'tipSize'])

/** Messages only a screenshot's page sends, and the only ones it may: it holds a picture of the whole screen, and asks for nothing but to hand over what the person made of it. */
const SHOT_ONLY: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>(['shotReady', 'shotShown', 'shotBegan', 'shotHover', 'shotCancel', 'shotEffects', 'shotDone', 'shotRecord', 'shotSound', 'shotProbe', 'shotSpan', 'shotCursor', 'shotKeep'])

/** Messages only the Screenshots window sends, and the only ones it may, with the look of what is drawn, which it shares with a screenshot's page: it holds screenshots, and hands over what the person made of them. */
const SHOTS_ONLY: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>(['shotsReady', 'shotsWant', 'shotsEdit', 'shotsAction', 'shotsDrag', 'shotsWindow'])
const SHOT_LOOK: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>(['shotStyle', 'shotTool'])

/** Messages only a recording's strip sends, and the only ones it may: it sees the whole screen, so it names no file and no source; main holds both. */
const RECORD_ONLY: ReadonlySet<ToHost['type']> = new Set<ToHost['type']>(['recordReady', 'recordSize', 'recordRolling', 'recordChunk', 'recordEnded', 'recordAct'])

export function messageAllowed(page: Page, type: string): boolean {
  if (page === 'other') return false
  if (SHOT_LOOK.has(type as ToHost['type'])) return page === 'shot' || page === 'shots'
  if (SHOT_ONLY.has(type as ToHost['type'])) return page === 'shot'
  if (page === 'shot') return false
  if (SHOTS_ONLY.has(type as ToHost['type'])) return page === 'shots'
  if (page === 'shots') return false
  if (RECORD_ONLY.has(type as ToHost['type'])) return page === 'record'
  if (page === 'record') return false
  if (MENU_ONLY.has(type as ToHost['type'])) return page === 'menu'
  if (page === 'menu') return false
  if (TIP_ONLY.has(type as ToHost['type'])) return page === 'tip'
  if (page === 'tip') return false
  if (TALK_ONLY.has(type as ToHost['type'])) return page === 'talk'
  // A phrase's sound for a problem report comes from the badge that recorded it, and from no other page.
  if (type === 'dictationKept' || type === 'dictationPcm') return page === 'dictation'
  // The talk window listens too: the tray shows the red dot meanwhile.
  if (type === 'micRecording') return page === 'app' || page === 'talk'
  return page === 'app' || !APP_ONLY.has(type as ToHost['type'])
}

/** The settings a page other than the app window may change: the card its reading mode. */
const PAGE_SETTINGS: Partial<Record<Page, ReadonlySet<string>>> = {
  card: new Set(['oneAtATime']),
}

/** Whether `page` may save this settings patch: the app window any, the card only its own. */
export function patchAllowed(page: Page, patch: unknown): boolean {
  if (page === 'app') return true
  const own = PAGE_SETTINGS[page]
  return !!own && !!patch && typeof patch === 'object' && Object.keys(patch).every(key => own.has(key))
}

/** The path a route reaches, as fetch resolves it from the engine's address (%2e%2e and \ are .. and / there). */
function reached(route: string): string {
  try {
    return new URL(`http://127.0.0.1${route}`).pathname
  } catch {
    return ''
  }
}

/** The dictation badge dictates and records a note; the talk window only dictates; the app window does everything; the others call nothing. */
export function callAllowed(page: Page, request: HostCall): boolean {
  if (page === 'app') return true
  const dictating = /^\/(dictate|recordings)([/?]|$)/
  if (page === 'dictation') return request.call === 'speech' && dictating.test(request.route) && dictating.test(reached(request.route))
  const hearing = /^\/dictate([/?]|$)/
  if (page === 'talk') return request.call === 'speech' && hearing.test(request.route) && hearing.test(reached(request.route))
  return false
}

/** Files the system may open from a page: notes and text; never a program, a script or a shortcut. */
const OPENABLE = new Set(['.md', '.txt'])

/**
 * Whether `p` may go to the system's "open" (ShellExecute runs .exe, .bat, .lnk and opens URLs): an
 * absolute path to a folder, or to a note or text file.
 */
export function openable(p: unknown, isDirectory: (p: string) => boolean): p is string {
  if (typeof p !== 'string' || !p || !path.win32.isAbsolute(p) || /^\\\\[?.]\\/.test(p) || /^[a-z][a-z0-9+.-]+:(?![\\/])/i.test(p)) return false
  if (OPENABLE.has(path.win32.extname(p).toLowerCase())) return true
  try {
    return isDirectory(p)
  } catch {
    return false
  }
}
