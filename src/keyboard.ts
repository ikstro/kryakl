// The main process's side of the keyboard helper (kbd-worker.ts): the thread
// runs only while one of its parts is on (the switch key, fixing as one types,
// the fix key, the layout badge, the translation over the selection) or a key field of the app window waits for a
// key (`record`), and gets the settings each time they change.
// The badge itself is a small window that never takes focus or clicks.

import * as path from 'node:path'
import { MessageChannel, Worker } from 'node:worker_threads'

import { BrowserWindow, screen } from 'electron'
import koffi from 'koffi'

import { calmWhenHidden } from './calm'
import { isAccelerator, isCopyTwice } from './hotkey'
import type { LearnedConfig } from './learning'
import { placeLayoutBadge, type Point, type Rect } from './placement'
import { RECORD_MS, type Caret, type KbdConfig, type KbdIn, type KbdOut, type KeyAction, type Learned, type LostKey, type PlaceHow } from './typist'
import type { KeyboardLayout } from './protocol'
import { myLanguages, type BadgeSize, type BadgeTime, type Settings } from './settings'
import { handleOf } from './winclip'
import { caretOf, foreground, installedLayouts, putOnTop } from './winkbd'

const user32 = koffi.load('user32.dll')
const PostThreadMessageW = user32.func('bool __stdcall PostThreadMessageW(uint32 tid, uint32 msg, uintptr w, intptr l)')
const WM_APP_PORT = 0x8000

/** The languages the layout fixer has word lists for (media/layout/<code>.txt). */
export const FIX_LANGUAGES = ['en', 'ru', 'uk', 'bg', 'mk', 'el', 'he', 'ar', 'fa', 'ka']

const BADGE = { width: 36, height: 22 }
/** With Caps Lock on, the badge says so too ("EN ⇪"). */
const BADGE_CAPS_WIDTH = 54
/** The layout badge's size the person chose, against BADGE, and how long it stays, in ms. */
const BADGE_SCALE: Readonly<Record<BadgeSize, number>> = { small: 1, medium: 1.4, large: 1.9 }
const BADGE_STAY: Readonly<Record<BadgeTime, number>> = { short: 900, medium: 1800, long: 3000 }
/** A word the badge says while Kryakl works stays up to this long, unless taken down sooner. */
const SAY_MS = 15_000

type MainAction = Exclude<KeyAction, 'switch' | 'fix' | 'layout'>

export type KeyboardEvents = {
  /** A fix was taken back: keep the word as typed from now on. */
  keep(word: string): void
  /** A word was fixed by itself: as typed, and what it became. */
  autoFixed(word: string, fixed: string): void
  /** The person fixed a word by hand; a word of theirs was typed right again (learning.ts). */
  fixedByHand(learned: Learned): void
  tally(hash: string, count: number, word?: Learned): void
  /** A learned fix that makes no word of a word, to forget. */
  unlearn(word: string): void
  /** A fix by hand was not learned: the field said it is a password or would not say; or it made no word of a word. */
  notLearned(why: 'field' | 'noWord'): void
  /** A layout switch a window never took: its program and the kind of field. */
  switchMissed(exe: string, field: string): void
  /** How the layout badge found its place in a program and kind of field, once for each. */
  badgePlaced(exe: string, field: string, how: PlaceHow | 'pointer'): void
  /** A key Kryakl took for held that Windows no longer held was let go of (its kind, never the key). */
  keyLost(kind: LostKey): void
  /** The fix key with a selection: convert it into the next of `cycle`; `layout` is the window's now; `again`: the text just converted, before the cursor, goes on. */
  selection(cycle: string[], layout: string, again: boolean): void
  /** A key Electron's shortcuts cannot hold, for selecting, snipping or a snip's text, was pressed. */
  hotkey(action: MainAction): void
  /** The program in front lately; whether it runs as administrator. */
  app(exe: string, elevated: boolean): void
  /** The layout in front, and Caps Lock (for the tray's icon). */
  layout(layout: string, caps: boolean): void
  /** Another program pressed keys by itself. */
  foreignKeys(): void
  /** A key went down or up while a key field waits for one (`record`): KeyboardEvent.code, at (ms since 1970). */
  recorded(code: string, down: boolean, at: number): void
  /** A key the open menu took (KeyboardEvent.code). */
  menuKey(code: string): void
  /** Another key, a click elsewhere or another window closed the menu. */
  menuClosed(): void
  /** Text was selected with the mouse while the tip's modifier was held, now let go: where the button went down and up (physical pixels). */
  tipSelected(from: Point, to: Point): void
  /** A click, a key or the wheel: the translation over the selection goes. */
  tipAway(): void
  failed(message: string): void
}

/** Windows' keyboard layouts for the settings: the language's name in English and its short tag. */
export function keyboardLayouts(): KeyboardLayout[] {
  const names = new Intl.DisplayNames(['en'], { type: 'language' })
  return installedLayouts().map(l => {
    let name = l.tag || l.id
    try {
      if (l.tag) name = names.of(l.tag) ?? l.tag
    } catch {
      // A tag Intl does not know keeps its own form.
    }
    return { id: l.id, name, short: (l.tag.split('-')[0] ?? l.id).toUpperCase(), lang: (l.tag.split('-')[0] ?? '').toLowerCase() }
  })
}

export class KeyboardHelper {
  private worker: Worker | undefined
  private port: import('node:worker_threads').MessagePort | undefined
  private tid = 0
  private badge: BrowserWindow | undefined
  private badgeTimer: NodeJS.Timeout | undefined
  private badgeSize: BadgeSize = 'small'
  private badgeTime: BadgeTime = 'short'
  private shorts = new Map<string, string>()
  /** A part of the settings needs the thread; a key field waits for a key (and stops waiting by itself after RECORD_MS). */
  private needed = false
  private recording = false
  private recordTimer: NodeJS.Timeout | undefined

  constructor(
    private readonly workerPath: string,
    private readonly wordsDir: string,
    /** The sounds, out of the app's archive: Windows plays them from a file of its own. */
    private readonly soundsDir: string,
    private readonly events: KeyboardEvents,
  ) {}

  /**
   * Starts, configures or ends the thread for these settings: the layout keys
   * are always its, the others only when Electron's shortcuts cannot hold them
   * (a double tap of Ctrl, a side button of the mouse). Paused, it keeps the
   * pause key only, when that is its.
   */
  apply(s: Settings, learned: LearnedConfig): void {
    this.badgeSize = s.layoutBadgeSize
    this.badgeTime = s.layoutBadgeTime
    const keys: KbdConfig['keys'] = {}
    // Ctrl+C twice is the clipboard's (main.ts), never the thread's.
    const its = (key: string) => !!key && !isAccelerator(key) && !isCopyTwice(key)
    // Nobody's outside a recording: during one, always the thread's, as a shortcut of Electron's would not reach through a full screen.
    if (this.videoNow && s.videoZoomKey && !isCopyTwice(s.videoZoomKey)) keys.zoom = s.videoZoomKey
    if (s.paused) {
      if (its(s.pauseKey)) keys.pause = s.pauseKey
      // Kryakl paused while the screen is being recorded: the key still stops the recording.
      if (this.videoNow && s.videoKey && !isCopyTwice(s.videoKey)) keys.video = s.videoKey
    } else {
      if (s.switchKey && s.switchOn) keys.switch = s.switchKey
      if (s.fixKey && s.fixKeyOn) keys.fix = s.fixKey
      // Always the thread's, with a modifier too: Electron's shortcut would end what was typed before the menu's fix item could fix it.
      if (s.menuKey && !isCopyTwice(s.menuKey)) keys.menu = s.menuKey
      // Always the thread's: the hook runs before Windows' own use of Print Screen, which a shortcut of Electron's may lose to.
      if (s.shotKey && !isCopyTwice(s.shotKey)) keys.shot = s.shotKey
      if (s.shotWindowKey && !isCopyTwice(s.shotWindowKey)) keys.shotWindow = s.shotWindowKey
      if (s.videoKey && !isCopyTwice(s.videoKey)) keys.video = s.videoKey
      for (const [action, key] of [
        ['select', s.selectKey],
        ['snip', s.snipKey],
        ['translate', s.translateKey],
        ['text', s.textKey],
        ['inPlace', s.inPlaceKey],
        ['check', s.checkKey],
        ['type', s.typeKey],
        ['typeCheck', s.typeCheckKey],
        ['dictate', s.dictateKey],
        ['english', s.englishKey],
        ['note', s.noteKey],
        ['again', s.againKey],
        ['practice', s.practiceKey],
        ['talk', s.talkKey],
        ['pause', s.pauseKey],
        ['window', s.windowKey],
      ] as const) {
        if (its(key)) keys[action] = key
      }
    }
    const on = !s.paused
    const layoutKeys = on && s.switchOn ? s.layoutKeys : {}
    const apps = Object.fromEntries(s.apps.map(a => [a.exe, { off: a.off, layout: a.layout }]))
    const watched = on && (s.autoFix || s.tipOn || s.layoutBadge || s.trayLayout || s.switchSound || Object.keys(layoutKeys).length > 0 || s.apps.some(a => a.layout))
    this.needed = Object.keys(keys).length > 0 || watched
    if (!this.needed && !this.recording) return this.stop()
    const config: KbdConfig = {
      keys,
      layoutKeys,
      autoFix: on && s.autoFix,
      fixTwoCaps: s.fixTwoCaps,
      fixCapsLock: s.fixCapsLock,
      keepCaps: s.keepCaps,
      fixOnPause: s.fixOnPause,
      fixSound: s.fixSound,
      clickFile: path.join(this.soundsDir, 'fix.wav'),
      switchSound: on && s.switchSound,
      switchFiles: [1, 2, 3].map(n => path.join(this.soundsDir, 'switch', `${s.switchSoundName}-${n}.wav`)),
      badge: on && s.layoutBadge,
      badgeOnFocus: s.layoutBadgeFocus,
      trayLayout: on && s.trayLayout,
      cycle: s.layouts,
      languages: myLanguages(s),
      apps: on ? apps : {},
      keepWords: s.keepWords,
      // Learning is for fixing: with neither fixing as one types nor the fix key, no field is asked about and nothing counted.
      learn: on && s.learn && (s.autoFix || !!keys.fix),
      ...learned,
      quietFullScreen: s.quietFullScreen,
      words: Object.fromEntries(FIX_LANGUAGES.map(code => [code, path.join(this.wordsDir, `${code}.txt`)])),
      tip: on && s.tipOn ? s.tipMod : '',
    }
    // Kept for a key field alone: no part of it acts (nothing is fixed, so nothing is learned).
    if (!this.needed) config.learn = false
    const fresh = !this.worker
    if (fresh) this.start()
    this.post({ type: 'config', config })
    // A thread started during a dictation learns of it at once.
    if (fresh && this.dictatingNow) this.post({ type: 'dictating', on: true })
    if (fresh && this.shootingNow) this.post({ type: 'shooting', on: true })
    if (fresh && this.videoNow) this.post({ type: 'videoRecording', on: true })
  }

  /** The screenshot frame opened or closed: meanwhile nothing typed is fixed or learned, and no key of Kryakl's acts. */
  shooting(on: boolean): void {
    if (on === this.shootingNow) return
    this.shootingNow = on
    if (this.worker) this.post({ type: 'shooting', on })
  }

  private shootingNow = false

  /** The screen is being recorded: its key stops it wherever the person is. */
  videoRecording(on: boolean): void {
    if (on === this.videoNow) return
    this.videoNow = on
    if (this.worker) this.post({ type: 'videoRecording', on })
  }

  private videoNow = false

  /** The main process is done with the selection: converted, the cursor after it, the fix key goes on with it. */
  converted(done: boolean): void {
    this.post({ type: 'converted', done })
  }

  /** A dictation started or ended: its keys then work in full screen too. */
  dictating(on: boolean): void {
    if (on === this.dictatingNow) return
    this.dictatingNow = on
    if (this.worker) this.post({ type: 'dictating', on })
  }

  private dictatingNow = false

  /**
   * A key field of the app window (`hwnd`) waits for a key, or no longer: the
   * thread reports the keys pressed there and keeps them from Windows, so
   * Ctrl+Esc, Shift+Caps Lock or Alt can be recorded; it starts for this when
   * nothing else needs it, and ends after. RECORD_MS at most, whatever the page says.
   */
  record(on: boolean, hwnd: bigint = 0n): void {
    if (this.recordTimer) clearTimeout(this.recordTimer)
    this.recordTimer = undefined
    this.recording = on
    if (on) {
      if (!this.worker) {
        this.start()
        if (this.dictatingNow) this.post({ type: 'dictating', on: true })
      }
      this.post({ type: 'record', on: true, hwnd })
      this.recordTimer = setTimeout(() => this.record(false), RECORD_MS)
      return
    }
    if (!this.worker) return
    if (this.needed) this.post({ type: 'record', on: false })
    else this.stop()
  }

  /** The menu on one key opened or closed: while open the thread takes its keys (`codes`), and knows where it is on the screen (`rect`, physical pixels). */
  menu(on: boolean, codes: string[] = [], rect?: Rect): void {
    this.post(rect ? { type: 'menu', on, codes, rect } : { type: 'menu', on, codes })
  }

  /** The translation over the selection shows, or no longer: while it shows, the thread says when a click, a key or the wheel puts it away. */
  tip(on: boolean): void {
    if (this.worker) this.post({ type: 'tip', on })
  }

  /** The fix key's action, asked by the menu. */
  fixNow(): void {
    this.post({ type: 'fix' })
  }

  /** Switches the window in front to a layout. */
  switchTo(layout: string): void {
    this.post({ type: 'switchTo', layout })
  }

  dispose(): void {
    if (this.recordTimer) clearTimeout(this.recordTimer)
    this.recording = false
    this.stop()
    this.badge?.destroy()
    this.badge = undefined
  }

  private start(): void {
    const { port1, port2 } = new MessageChannel()
    const worker = new Worker(this.workerPath, { workerData: { port: port2 }, transferList: [port2] })
    this.worker = worker
    this.port = port1
    this.tid = 0
    port1.on('message', (message: KbdOut) => this.onMessage(message))
    worker.on('error', error => this.events.failed(error.message))
    worker.on('exit', () => {
      if (this.worker !== worker) return
      this.worker = undefined
      this.port?.close()
      this.port = undefined
    })
  }

  private stop(): void {
    const worker = this.worker
    if (!worker) return
    this.post({ type: 'quit' })
    this.worker = undefined
    this.port?.close()
    this.port = undefined
    // The thread unhooks and ends by itself; a stuck one is ended anyway.
    setTimeout(() => void worker.terminate(), 1000)
  }

  private post(message: KbdIn): void {
    this.port?.postMessage(message)
    if (this.tid) PostThreadMessageW(this.tid, WM_APP_PORT, 0, 0)
  }

  private onMessage(message: KbdOut): void {
    switch (message.type) {
      case 'thread':
        this.tid = message.tid
        PostThreadMessageW(this.tid, WM_APP_PORT, 0, 0)
        return
      case 'layout':
        if (message.badge) this.showBadge(message.layout, message.caps, message.caret, message.box)
        this.events.layout(message.layout, message.caps)
        return
      case 'keep':
        this.events.keep(message.word)
        return
      case 'autoFixed':
        this.events.autoFixed(message.word, message.fixed)
        return
      case 'fixedByHand':
        this.events.fixedByHand({ word: message.word, lang: message.lang })
        return
      case 'tally':
        this.events.tally(message.hash, message.count, message.word)
        return
      case 'unlearn':
        this.events.unlearn(message.word)
        return
      case 'notLearned':
        this.events.notLearned(message.why)
        return
      case 'switchMissed':
        this.events.switchMissed(message.exe, message.field)
        return
      case 'badgePlaced':
        this.events.badgePlaced(message.exe, message.field, message.how)
        return
      case 'keyLost':
        this.events.keyLost(message.kind)
        return
      case 'selection':
        this.events.selection(message.cycle, message.layout, message.again)
        return
      case 'hotkey':
        this.events.hotkey(message.action)
        return
      case 'app':
        this.events.app(message.exe, message.elevated)
        return
      case 'foreignKeys':
        this.events.foreignKeys()
        return
      case 'recorded':
        this.events.recorded(message.code, message.down, message.at)
        return
      case 'menuKey':
        this.events.menuKey(message.code)
        return
      case 'menuClosed':
        this.events.menuClosed()
        return
      case 'tipSelected':
        this.events.tipSelected(message.from, message.to)
        return
      case 'tipAway':
        this.events.tipAway()
        return
      case 'error':
        this.events.failed(message.message)
        return
    }
  }

  // ---------------------------------------------------------------- the badge

  shortOf(layout: string): string {
    if (!this.shorts.has(layout)) for (const l of keyboardLayouts()) this.shorts.set(l.id, l.short)
    return this.shorts.get(layout) ?? '?'
  }

  /** A word in the badge by the text cursor while Kryakl works there (Translate in place); empty hides it. */
  say(text: string, ms = SAY_MS): void {
    if (!text) {
      if (this.badgeTimer) clearTimeout(this.badgeTimer)
      if (this.badge && !this.badge.isDestroyed()) this.badge.hide()
      return
    }
    const front = foreground()
    // A word or two: the badge as wide as its text (its mono caption, about 7 px a letter).
    const width = Math.max(BADGE.width, Math.ceil(text.length * 7.2) + 18)
    this.showBadgeText(text, { width, height: BADGE.height }, { caret: front.tid ? caretOf(front.tid) : undefined }, ms)
  }

  /** The badge as it is set, by the pointer: a setting of its was just changed. */
  showBadgeNow(): void {
    const front = keyboardLayouts()[0]
    if (front) this.showBadge(front.id, false)
  }

  /** Shows the layout's short name (and Caps Lock, when on) by the text cursor or the field (physical pixels), or by the pointer when the program names neither. */
  private showBadge(layout: string, caps: boolean, caret?: Caret, box?: Rect): void {
    const scale = BADGE_SCALE[this.badgeSize]
    const size = { width: Math.round((caps ? BADGE_CAPS_WIDTH : BADGE.width) * scale), height: Math.round(BADGE.height * scale) }
    this.showBadgeText(`${this.shortOf(layout)}${caps ? ' ⇪' : ''}`, size, { caret, box }, BADGE_STAY[this.badgeTime], this.badgeSize)
  }

  private showBadgeText(text: string, size: { width: number; height: number }, place: { caret?: Caret | undefined; box?: Rect | undefined }, ms: number, look: BadgeSize = 'small'): void {
    const win = this.badgeWindow()
    const pointer = screen.getCursorScreenPoint()
    const c = place.caret
    const top = c && screen.screenToDipPoint({ x: c.x, y: c.y })
    const caret = c && top ? { x: top.x, top: top.y, bottom: screen.screenToDipPoint({ x: c.x, y: c.y + c.h }).y } : undefined
    const box = place.box && screen.screenToDipRect(null, place.box)
    const area = screen.getDisplayNearestPoint(caret ? { x: Math.round(caret.x), y: Math.round(caret.top) } : box ? { x: Math.round(box.x), y: Math.round(box.y) } : pointer).workArea
    win.setBounds(placeLayoutBadge({ ...(caret ? { caret } : {}), ...(box ? { box } : {}), pointer }, size, area))
    void win.webContents.executeJavaScript(`{ const b = document.getElementById('badge'); b.textContent = ${JSON.stringify(text)}; b.className = ${JSON.stringify(look)} }`).catch(() => undefined)
    win.showInactive()
    // Windows sometimes leaves a window kept on top under others, its flag still set (winkbd.ts putOnTop).
    putOnTop(handleOf(win))
    if (this.badgeTimer) clearTimeout(this.badgeTimer)
    this.badgeTimer = setTimeout(() => win.hide(), ms)
  }

  private badgeWindow(): BrowserWindow {
    if (this.badge && !this.badge.isDestroyed()) return this.badge
    const win = new BrowserWindow({
      ...BADGE,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setIgnoreMouseEvents(true)
    calmWhenHidden(win)
    void win.loadFile(path.join(path.dirname(this.wordsDir), 'badge.html'))
    this.badge = win
    return win
  }
}
