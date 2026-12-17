// The translation over the selection (2026-11-30, the owner): a small window
// above text selected with the mouse while a modifier was held (typist.ts
// `armTip`), drawn by media/tip.html (webview/tip.ts), made at the first use and
// hidden between uses. It never takes the keyboard nor a click, so the program
// keeps its focus and its selection: a click anywhere, a key, the wheel or
// another window in front puts it away (the keyboard thread says, `tipAway`).
// What it shows is main.ts's (`showTip`).

import { BrowserWindow, screen } from 'electron'

import { calmWhenHidden } from './calm'
import { frameWindow } from './dwm'
import { t } from './i18n'
import { placeTip, type Point } from './placement'
import type { TipView, ToHost, ToView } from './protocol'
import { handleOf } from './winclip'
import { foreground, putOnTop } from './winkbd'

/** Its first size, until the page says how big the translation is. */
const WIDTH = 460
const HEIGHT = 120
/** The window's own edge, a pixel each side (Windows 11 draws over it). */
const EDGE = 2
/** At most this share of the screen's height: the page fades out what is longer. */
const MOST_HEIGHT = 0.4
/** How often the window in front is looked at while it shows: another window in front puts it away. */
const LOOK_MS = 400

export type TipOptions = {
  page: string
  preload: string
  query: () => Record<string, string>
  /** The window's ground and edge, in the theme's colors. */
  background: () => string
  border: () => string
  /** It shows, or no longer: while it shows, the keyboard thread says when a click, a key or the wheel puts it away. */
  keys: (on: boolean) => void
  log: (win: BrowserWindow) => void
}

export class SelectionTip {
  private win: BrowserWindow | undefined
  private ready = false
  /** A tip is asked for and not put away: its text may still be on its way. */
  private live = false
  /** Its window is up. */
  private shown = false
  /** The tip asked last; an older one's translation is dropped. */
  private asked = 0
  private view: TipView | undefined
  private size: { width: number; height: number } | undefined
  /** Where the mouse went down and up over the selection, in the screen's DIPs, and the window it was selected in. */
  private from: Point = { x: 0, y: 0 }
  private to: Point = { x: 0, y: 0 }
  private hwnd = 0n
  private look: NodeJS.Timeout | undefined

  constructor(private readonly o: TipOptions) {}

  /**
   * A new translation over the selection between these points (physical
   * pixels), selected in window `hwnd`: the one before goes; its window is made
   * now, so its page is ready by the time the text is. From now on a click, a
   * key or the wheel puts it away, also before it shows (the text is still
   * being copied or translated). Its number, for `update`.
   */
  begin(from: Point, to: Point, hwnd: bigint): number {
    this.hide()
    this.from = screen.screenToDipPoint(from)
    this.to = screen.screenToDipPoint(to)
    this.hwnd = hwnd
    this.live = true
    this.o.keys(true)
    this.window()
    return ++this.asked
  }

  /** What tip `id` shows now; the window comes up once its page has measured it. */
  update(id: number, view: TipView): void {
    if (!this.wanted(id)) return
    this.view = view
    this.send()
  }

  /** Whether `id` is still the tip asked last and not put away: a translation still worth making. */
  wanted(id: number): boolean {
    return id === this.asked && this.live
  }

  /** Puts it away; what it showed is dropped, so the next one never shows a trace of it. */
  hide(): void {
    if (this.look) clearInterval(this.look)
    this.look = undefined
    this.view = undefined
    this.size = undefined
    if (this.live) this.o.keys(false)
    this.live = false
    this.shown = false
    if (this.win && !this.win.isDestroyed()) this.win.hide()
    this.send()
  }

  /** The page's messages; true when the message was the tip's. */
  onMessage(message: ToHost): boolean {
    switch (message.type) {
      case 'tipReady':
        this.ready = true
        if (this.view) this.send()
        return true
      case 'tipSize':
        if (!this.view) return true
        this.size = { width: Math.ceil(message.width) + EDGE, height: Math.ceil(message.height) + EDGE }
        this.place()
        return true
      default:
        return false
    }
  }

  /** The interface's language changed: the window is made again in it at the next selection. */
  languageChanged(): void {
    this.hide()
    this.win?.destroy()
  }

  /** Windows' or the app's theme changed: its ground and edge follow; the page follows by itself. */
  repaint(): void {
    if (!this.win || this.win.isDestroyed()) return
    this.win.setBackgroundColor(this.o.background())
    frameWindow(this.win, { corner: 'round', border: this.o.border() })
  }

  private send(): void {
    if (!this.win || this.win.isDestroyed() || !this.ready) return
    this.win.webContents.send('to-view', { type: 'tip', view: this.view ?? null } satisfies ToView)
  }

  /** Above the selection, on its screen and inside its work area; it comes up without taking the keyboard. */
  private place(): void {
    const win = this.win
    if (!win || win.isDestroyed() || !this.size || !this.view) return
    const area = screen.getDisplayNearestPoint({ x: Math.round(this.to.x), y: Math.round(this.to.y) }).workArea
    const size = { width: this.size.width, height: Math.min(this.size.height, Math.round(area.height * MOST_HEIGHT)) }
    win.setBounds(placeTip(this.from, this.to, size, area))
    if (this.shown) return
    this.shown = true
    win.showInactive()
    putOnTop(handleOf(win))
    this.look = setInterval(() => {
      if (foreground().hwnd !== this.hwnd) this.hide()
    }, LOOK_MS)
  }

  private window(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win
    const win = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      // The program keeps the keyboard and its selection, and a click goes through it to what is under it.
      focusable: false,
      title: t('app.name'),
      backgroundColor: this.o.background(),
      // The window shows only once its page has measured the translation (`tipSize`), and a page throttled in the
      // background measures nothing once the window has been hidden, even before it ever showed (measured 2026-12-01:
      // a tip after a selection that copied nothing, or after the first tip, never came up). As the menu's window.
      webPreferences: { preload: this.o.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
    })
    frameWindow(win, { corner: 'round', border: this.o.border() })
    calmWhenHidden(win)
    win.setAlwaysOnTop(true, 'pop-up-menu')
    win.setIgnoreMouseEvents(true)
    win.removeMenu()
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    this.o.log(win)
    win.on('closed', () => {
      if (this.win !== win) return
      this.win = undefined
      this.ready = false
      this.shown = false
    })
    void win.loadFile(this.o.page, { query: this.o.query() })
    this.win = win
    return win
  }
}
