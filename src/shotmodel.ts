// A screenshot's frame and what is drawn on it: geometry and history, with no
// window or canvas, so all of it is tested. Every coordinate is in the
// picture's own pixels (physical ones); the page turns the pointer's into these.

export type Point = { x: number; y: number }
export type Box = { x: number; y: number; width: number; height: number }

export const SHOT_COLORS = ['#e5383b', '#ffd60a', '#2fb344', '#2f6fed', '#111111', '#ffffff'] as const

/** The look of what is drawn: its color, one of three sizes, and a dashed outline. */
export type ShotStyle = { color: string; size: 0 | 1 | 2; dashed: boolean }

export const SHOT_STYLE: ShotStyle = { color: SHOT_COLORS[0], size: 1, dashed: false }

/** A style as kept in the settings, whatever the file holds. */
export function shotStyleOf(raw: unknown): ShotStyle {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ShotStyle, unknown>>
  return {
    color: SHOT_COLORS.includes(r.color as (typeof SHOT_COLORS)[number]) ? (r.color as string) : SHOT_STYLE.color,
    size: r.size === 0 || r.size === 1 || r.size === 2 ? r.size : SHOT_STYLE.size,
    dashed: r.dashed === true,
  }
}

/** The tools in the bar's order, each with the physical key that picks it, in any keyboard layout. */
export const SHOT_TOOLS = [
  { id: 'rect', code: 'KeyR', letter: 'R' },
  { id: 'ellipse', code: 'KeyE', letter: 'E' },
  { id: 'arrow', code: 'KeyA', letter: 'A' },
  { id: 'line', code: 'KeyL', letter: 'L' },
  { id: 'pen', code: 'KeyF', letter: 'F' },
  { id: 'marker', code: 'KeyH', letter: 'H' },
  { id: 'text', code: 'KeyT', letter: 'T' },
  { id: 'step', code: 'KeyN', letter: 'N' },
  { id: 'blur', code: 'KeyB', letter: 'B' },
  { id: 'pixel', code: 'KeyP', letter: 'P' },
] as const

export type Tool = (typeof SHOT_TOOLS)[number]['id']

export function toolOfCode(code: string): Tool | undefined {
  return SHOT_TOOLS.find(tool => tool.code === code)?.id
}

/** A tool as kept in the settings, whatever the file holds; '' for none yet. */
export function shotToolOf(raw: unknown): Tool | '' {
  return SHOT_TOOLS.find(tool => tool.id === raw)?.id ?? ''
}

/** What a tool's second row offers: color and size, and a dashed outline; blur and pixels offer nothing. */
export function optionsOf(tool: Tool): { color: boolean; size: boolean; dashed: boolean } {
  if (tool === 'blur' || tool === 'pixel') return { color: false, size: false, dashed: false }
  return { color: true, size: true, dashed: tool === 'rect' || tool === 'ellipse' || tool === 'arrow' || tool === 'line' }
}

export type Shape =
  | { id: number; kind: 'rect' | 'ellipse' | 'blur' | 'pixel'; box: Box; style: ShotStyle }
  | { id: number; kind: 'arrow' | 'line'; from: Point; to: Point; style: ShotStyle }
  | { id: number; kind: 'pen' | 'marker'; points: Point[]; style: ShotStyle }
  | { id: number; kind: 'text'; at: Point; text: string; style: ShotStyle }
  | { id: number; kind: 'step'; at: Point; style: ShotStyle }

/** The frame and what is drawn: one step of the history. */
export type Scene = { frame: Box; shapes: readonly Shape[] }

export type History = { now: Scene; past: readonly Scene[]; future: readonly Scene[] }

/** Undo goes this many steps back. */
const MOST_STEPS = 100

export function historyOf(scene: Scene): History {
  return { now: scene, past: [], future: [] }
}

/** A new step: what was undone is gone. */
export function commit(history: History, now: Scene): History {
  if (now === history.now) return history
  return { now, past: [...history.past, history.now].slice(-MOST_STEPS), future: [] }
}

export function undo(history: History): History {
  const before = history.past[history.past.length - 1]
  if (!before) return history
  return { now: before, past: history.past.slice(0, -1), future: [history.now, ...history.future] }
}

export function redo(history: History): History {
  const after = history.future[0]
  if (!after) return history
  return { now: after, past: [...history.past, history.now], future: history.future.slice(1) }
}

// ---------------------------------------------------------------- boxes

export function boxOf(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
}

/** Shift while drawing a frame, a rectangle or an ellipse: a square from `a` toward `b`, as big as the longer side. */
export function squareOf(a: Point, b: Point): Box {
  const side = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))
  return boxOf(a, { x: a.x + (b.x < a.x ? -side : side), y: a.y + (b.y < a.y ? -side : side) })
}

/** The sizes Alt takes a frame to, until the person makes the list their own: ShareX's. "1280×720", in the picture's pixels. */
export const SHOT_SIZES: readonly string[] = ['426×240', '640×360', '854×480', '1280×720', '1920×1080']
const MOST_SIZES = 60
const MOST_SIDE = 20000

/** A size as typed ("1280x720", "1280 на 720" with any sign or word between), written one way; '' for no size. */
export function sizeForm(text: string): string {
  const found = /^\s*(\d{1,5})\s*(?:[^\d\s]+\s*|\s)(\d{1,5})\s*$/.exec(text)
  const [width, height] = [Number(found?.[1]), Number(found?.[2])]
  return width >= MIN_FRAME && height >= MIN_FRAME && width <= MOST_SIDE && height <= MOST_SIDE ? `${width}×${height}` : ''
}

const sidesOf = (size: string) => {
  const [width = 0, height = 0] = size.split('×').map(Number)
  return { width, height }
}

/** The sizes as kept in the settings, whatever the file holds, the smallest first; an empty list is the person's. */
export function shotSizesOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...SHOT_SIZES]
  const area = (size: string) => sidesOf(size).width * sidesOf(size).height
  const sizes = raw.map(size => (typeof size === 'string' ? sizeForm(size) : '')).filter(Boolean)
  return [...new Set(sizes)].sort((a, b) => area(a) - area(b)).slice(0, MOST_SIZES)
}

/**
 * Alt while a frame is drawn: from `a` toward `b`, the size of the list nearest
 * to the one drawn, among those that fit there; undefined when none does. Always
 * the nearest, not only a near one as in ShareX, so with Alt held the frame is
 * never of a size that is not in the list.
 */
export function snapSize(a: Point, b: Point, sizes: readonly string[], bounds: Box): Box | undefined {
  const drawn = boxOf(a, b)
  let best: { box: Box; off: number } | undefined
  for (const { width, height } of sizes.map(sidesOf)) {
    const box = { x: b.x < a.x ? a.x - width : a.x, y: b.y < a.y ? a.y - height : a.y, width, height }
    if (!holds(bounds, box)) continue
    const off = Math.hypot(width - drawn.width, height - drawn.height)
    if (!best || off < best.off) best = { box, off }
  }
  return best?.box
}

/** Shift on a line or an arrow: the nearest of eight directions, as long as the pointer has it. */
export function snap45(a: Point, b: Point): Point {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const angle = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * (Math.PI / 4)
  return { x: Math.round(a.x + Math.cos(angle) * length), y: Math.round(a.y + Math.sin(angle) * length) }
}

/** The arrow keys on a frame: moved within `bounds`; `grow`: its right or bottom edge instead, never under MIN_FRAME. */
export function nudge(frame: Box, dx: number, dy: number, bounds: Box, grow: boolean): Box {
  const limit = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
  if (grow) {
    return {
      ...frame,
      width: limit(frame.width + dx, Math.min(MIN_FRAME, frame.width), bounds.x + bounds.width - frame.x),
      height: limit(frame.height + dy, Math.min(MIN_FRAME, frame.height), bounds.y + bounds.height - frame.y),
    }
  }
  return {
    ...frame,
    x: limit(frame.x + dx, bounds.x, bounds.x + bounds.width - frame.width),
    y: limit(frame.y + dy, bounds.y, bounds.y + bounds.height - frame.height),
  }
}

/** The part of `box` inside `bounds`; an empty box when none is. */
export function clampBox(box: Box, bounds: Box): Box {
  const x = Math.max(box.x, bounds.x)
  const y = Math.max(box.y, bounds.y)
  const right = Math.min(box.x + box.width, bounds.x + bounds.width)
  const bottom = Math.min(box.y + box.height, bounds.y + bounds.height)
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }
}

export function inBox(box: Box, p: Point): boolean {
  return p.x >= box.x && p.x < box.x + box.width && p.y >= box.y && p.y < box.y + box.height
}

/**
 * What a click can take: a window, or a panel inside one, as much of it as is on
 * this monitor. `whole`: all of it, when it goes on across another monitor
 * (so partly outside this one). `full`: a page with the scrollbars it was cut free of.
 */
export type ShotTarget = Box & { panel?: boolean; whole?: Box; full?: Box }

/** This much of a window on another monitor is its border or its shadow, not a part of it. */
const SLIVER = 8

/** All that shows of a box that stands on two monitors or more; undefined for one on a single monitor. */
export function acrossMonitors(box: Box, monitors: readonly Box[]): Box | undefined {
  const parts = monitors.map(m => clampBox(box, m)).filter(part => part.width > SLIVER && part.height > SLIVER)
  if (parts.length < 2) return undefined
  const x = Math.min(...parts.map(p => p.x))
  const y = Math.min(...parts.map(p => p.y))
  return { x, y, width: Math.max(...parts.map(p => p.x + p.width)) - x, height: Math.max(...parts.map(p => p.y + p.height)) - y }
}

/** A target in the screen's pixels as one monitor shows it, in that monitor's own; undefined when it is not there. */
export function targetOn(target: ShotTarget, monitor: Box, monitors: readonly Box[]): ShotTarget | undefined {
  const local = (box: Box): Box => ({ x: box.x - monitor.x, y: box.y - monitor.y, width: box.width, height: box.height })
  const box = clampBox(local(target), { x: 0, y: 0, width: monitor.width, height: monitor.height })
  if (box.width <= 0 || box.height <= 0) return undefined
  const whole = acrossMonitors(target, monitors)
  return { ...box, ...(target.panel ? { panel: true } : {}), ...(whole ? { whole: local(whole) } : {}), ...(target.full ? { full: clampBox(local(target.full), { x: 0, y: 0, width: monitor.width, height: monitor.height }) } : {}) }
}

export type ChildWindow = { id: string; parent: string; box: Box }

/** Thinner than this is a splitter or a line, not a panel. */
const MIN_PANEL = 16
/** A child whose edges are all this close to its window's is the window (a maximized one hides 8 px on each side); one under a title bar is its content, a choice of its own. */
const WINDOW_EDGE = 16

/** The list without the windows named, and without their panels, which come right before each window (shot-worker.ts). */
export function withoutWindows<T extends { hwnd?: string; panel?: boolean }>(windows: readonly T[], drop: ReadonlySet<string>): T[] {
  const kept: T[] = []
  let panels: T[] = []
  for (const w of windows) {
    if (w.panel) {
      panels.push(w)
      continue
    }
    if (!drop.has(w.hwnd ?? '')) kept.push(...panels, w)
    panels = []
  }
  return [...kept, ...panels]
}

/**
 * The panels of one window, in the order a click looks for them: the deepest
 * before what holds it, the sibling on top before the one under it. Each is cut
 * to what shows of its parent. `children` come as Windows lists them, the top one first.
 */
export function panelsOf(top: string, frame: Box, children: readonly ChildWindow[]): Box[] {
  const byParent = new Map<string, ChildWindow[]>()
  for (const child of children) {
    const siblings = byParent.get(child.parent)
    if (siblings) siblings.push(child)
    else byParent.set(child.parent, [child])
  }
  const out: Box[] = []
  const walk = (parent: string, shown: Box): void => {
    for (const child of byParent.get(parent) ?? []) {
      const box = clampBox(child.box, shown)
      if (box.width <= 0 || box.height <= 0) continue
      walk(child.id, box)
      if (box.width >= MIN_PANEL && box.height >= MIN_PANEL && !nearBox(box, shown, SAME_EDGE) && !nearBox(box, frame, WINDOW_EDGE)) out.push(box)
    }
  }
  walk(top, frame)
  return out
}

/** Windows' taskbars (the main one and each other monitor's): no title, and their old inner windows do not match what Windows 11 draws, so no panels. */
export const SHELL_BARS: ReadonlySet<string> = new Set(['Shell_TrayWnd', 'Shell_SecondaryTrayWnd'])
/** A menu (Windows' own) and a tooltip: no title either. */
const UNTITLED_POPUPS: ReadonlySet<string> = new Set(['#32768', 'tooltips_class32'])
/** An untitled popup this much of its monitor or more is an overlay of some program's, not a menu. */
const MOST_OF_SCREEN = 0.8

export type UntitledWindow = { cls: string; popup: boolean; topmost: boolean; tool: boolean; box: Box }

/**
 * Whether a window with no title is one a click may take. Most untitled windows
 * are helpers no one sees; the taskbar, a menu and a tooltip are not (the owner,
 * 2026-11-10: the taskbar could not be taken), nor a program's own popup menu
 * (on top or a tool window, smaller than most of its monitor).
 */
export function keepsUntitled(w: UntitledWindow, monitors: readonly Box[]): boolean {
  if (SHELL_BARS.has(w.cls) || UNTITLED_POPUPS.has(w.cls)) return true
  if (!w.popup || !(w.topmost || w.tool) || w.box.width < MIN_PANEL || w.box.height < MIN_PANEL) return false
  const overlap = (m: Box) => clampBox(w.box, m)
  const home = monitors.map(m => ({ m, o: overlap(m) })).sort((a, b) => b.o.width * b.o.height - a.o.width * a.o.height)[0]
  if (!home || home.o.width <= 0 || home.o.height <= 0) return false
  return w.box.width * w.box.height < home.m.width * home.m.height * MOST_OF_SCREEN
}

/** UI Automation's control type of a web page (Chrome's, Edge's, an app's web view; Chrome's developer tools too). */
export const DOCUMENT_TYPE = 50030
/**
 * The parts a program names that hold others: a pane, a list, a toolbar, a
 * table. Never a button, a line of text or one item of a list: the panel round
 * them is what is wanted, and lighting every one of them made the frame jump.
 */
const PANEL_TYPES: ReadonlySet<number> = new Set([
  50004, // an edit field
  50008, // a list
  50009, // a menu
  50010, // a menu bar
  50017, // a status bar
  50018, // tabs
  50021, // a toolbar
  50023, // a tree
  50025, // a custom part
  50026, // a group
  50028, // a data grid
  50032, // a window inside
  50033, // a pane
  50034, // a table's header
  50036, // a table
  50037, // a title bar
])
/** Chrome, Edge, VS Code and the rest built on Chromium, and Firefox: a page or the whole window, nothing between. */
const WEB_WINDOWS = /^(Chrome_WidgetWin|MozillaWindowClass)/

export const isWebWindow = (cls: string): boolean => WEB_WINDOWS.test(cls)

/** Smaller than this is no page or panel worth taking. */
export const MIN_ELEMENT = 24
/** A page whose edges are all this close to its window's is the window. */
const SAME_EDGE = 4

/**
 * What a program that draws itself offers under the pointer (uia.ts elementsAt,
 * the narrowest first, in the picture's pixels): its page alone, as a panel of
 * `window`, cut to it; the window itself is the other choice (the owner,
 * 2026-11-10: "только внутреннюю страницу" or the whole Chrome, never its blocks).
 * Nothing when the pointer is over no page, or the page is the window itself
 * (an app that is all page): a browser's page with its tabs above takes most of
 * the window and is still the other choice.
 *
 * A program that is no browser and shows no page there (`web` false: Explorer,
 * Settings, Telegram, the taskbar) offers its panels instead, the narrowest
 * first, each cut to the one that holds it (2026-12-23, a tester: ShareX sees
 * more of them).
 *
 * `trim` takes the scrollbars off a page (scrollbars.ts).
 */
export function elementsOf(window: Box, boxes: readonly (Box & { type?: number })[], web = true, trim: (page: Box) => Box = page => page): ShotTarget[] {
  const worth = (box: Box) => box.width >= MIN_ELEMENT && box.height >= MIN_ELEMENT
  const page = boxes.find(b => b.type === DOCUMENT_TYPE)
  if (page) {
    const box = clampBox(page, window)
    if (!worth(box) || nearBox(box, window, SAME_EDGE)) return []
    const bare = trim(box)
    return [{ ...bare, panel: true, ...(sameBox(bare, box) ? {} : { full: box }) }]
  }
  if (web) return []
  const panels: ShotTarget[] = []
  let shown = window
  for (const { type, ...found } of [...boxes].reverse()) {
    const box = clampBox(found, shown)
    if (!worth(box)) break
    if (!PANEL_TYPES.has(type ?? 0) || nearBox(box, shown, SAME_EDGE) || nearBox(box, window, WINDOW_EDGE)) continue
    panels.unshift({ ...box, panel: true })
    shown = box
  }
  return panels
}

export function sameBox(a: Box, b: Box): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/** Whether two boxes are the same, give or take `edge` on each side. */
function nearBox(a: Box, b: Box, edge: number): boolean {
  const near = (p: number, q: number) => Math.abs(p - q) <= edge
  return near(a.x, b.x) && near(a.y, b.y) && near(a.x + a.width, b.x + b.width) && near(a.y + a.height, b.y + b.height)
}

/** Whether `outer` holds all of `inner`. */
function holds(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height
}

/**
 * The list with the parts a window named (`elementsOf`) put among that window's
 * own panels, which come right before it (shot-worker.ts): each part before the
 * first of them that holds it, so the narrowest still comes first, else right
 * before the window; a part that is one of those panels already is left out.
 * A page cut free of its scrollbars takes the place of a panel that is the same
 * page with them: a browser offers the page or the window, nothing between.
 * `window`: the window's place in the list.
 */
export function withParts<T extends ShotTarget>(targets: readonly T[], window: number, parts: readonly T[]): T[] {
  const list = targets.slice()
  if (!list[window] || list[window]!.panel) return list
  let first = window
  while (first > 0 && list[first - 1]!.panel) first--
  for (const part of parts) {
    const { full } = part
    const twin = full ? list.slice(first, window).findIndex(panel => nearBox(panel, full, SAME_EDGE)) : -1
    if (twin >= 0) {
      list.splice(first + twin, 1)
      window--
    }
    const panels = list.slice(first, window)
    if (panels.some(panel => nearBox(panel, part, SAME_EDGE))) continue
    const wider = panels.findIndex(panel => holds(panel, part))
    const at = wider < 0 ? window : first + wider
    list.splice(at, 0, part)
    window++
  }
  return list
}

/** What can be taken at a point, the narrowest first, up to and including its window. `targets`: each window's panels before it, the top window first. */
export function targetsAt<T extends ShotTarget>(targets: readonly T[], p: Point): T[] {
  const chain: T[] = []
  for (const target of targets) {
    if (!inBox(target, p)) continue
    chain.push(target)
    if (!target.panel) break
  }
  return chain
}

/** `up` steps wider than the narrowest at the point; never wider than its window. */
export function targetAt<T extends ShotTarget>(targets: readonly T[], p: Point, up: number): T | undefined {
  const chain = targetsAt(targets, p)
  return chain[Math.min(Math.max(0, up), chain.length - 1)]
}

/** A frame's edges and corners, or its inside. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move'

/** The part of the frame under the point, within `reach` of an edge; undefined outside it. */
export function handleAt(frame: Box, p: Point, reach: number): Handle | undefined {
  const right = frame.x + frame.width
  const bottom = frame.y + frame.height
  if (p.x < frame.x - reach || p.x > right + reach || p.y < frame.y - reach || p.y > bottom + reach) return undefined
  const north = Math.abs(p.y - frame.y) <= reach
  const south = Math.abs(p.y - bottom) <= reach
  const west = Math.abs(p.x - frame.x) <= reach
  const east = Math.abs(p.x - right) <= reach
  const edge = `${north ? 'n' : south ? 's' : ''}${west ? 'w' : east ? 'e' : ''}`
  if (edge) return edge as Handle
  return inBox(frame, p) ? 'move' : undefined
}

/** Smaller than this is no frame: a click, not a drag. */
export const MIN_FRAME = 4

/** The frame after dragging `handle` by (dx, dy): moved whole inside the screen, or one edge moved, never past the opposite one. */
export function dragFrame(from: Box, handle: Handle, dx: number, dy: number, bounds: Box): Box {
  if (handle === 'move') {
    return {
      ...from,
      x: Math.min(Math.max(from.x + dx, bounds.x), bounds.x + bounds.width - from.width),
      y: Math.min(Math.max(from.y + dy, bounds.y), bounds.y + bounds.height - from.height),
    }
  }
  let left = from.x
  let top = from.y
  let right = from.x + from.width
  let bottom = from.y + from.height
  if (handle.includes('w')) left = Math.min(Math.max(left + dx, bounds.x), right - MIN_FRAME)
  if (handle.includes('e')) right = Math.max(Math.min(right + dx, bounds.x + bounds.width), left + MIN_FRAME)
  if (handle.includes('n')) top = Math.min(Math.max(top + dy, bounds.y), bottom - MIN_FRAME)
  if (handle.includes('s')) bottom = Math.max(Math.min(bottom + dy, bounds.y + bounds.height), top + MIN_FRAME)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

// ---------------------------------------------------------------- shapes

/** The stroke of a size, in the picture's pixels; `scale`: the screen's. */
export function strokeOf(style: ShotStyle, scale: number): number {
  return [2, 4, 8][style.size]! * scale
}

/** A text's height of line, in the picture's pixels. */
export function fontOf(style: ShotStyle, scale: number): number {
  return [18, 26, 40][style.size]! * scale
}

/** A number's circle, across. */
export function stepOf(style: ShotStyle, scale: number): number {
  return [26, 34, 46][style.size]! * scale
}

/** The arrow's head for a stroke: its tip is `to`, its back corners these, the shaft ending at `neck`. */
export function arrowHead(from: Point, to: Point, stroke: number): { left: Point; right: Point; neck: Point } {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const length = Math.min(Math.hypot(to.x - from.x, to.y - from.y), Math.max(14, stroke * 4.5))
  const spread = Math.PI / 7
  const back = (a: number) => ({ x: to.x - length * Math.cos(angle + a), y: to.y - length * Math.sin(angle + a) })
  return { left: back(-spread), right: back(spread), neck: { x: to.x - length * 0.7 * Math.cos(angle), y: to.y - length * 0.7 * Math.sin(angle) } }
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  const along = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq))
  return Math.hypot(p.x - (a.x + along * dx), p.y - (a.y + along * dy))
}

/** How far a text or number reaches, measured by the page. */
export type Measure = (shape: Extract<Shape, { kind: 'text' | 'step' }>) => Box

/** The box around a shape, for its selection's outline. */
export function boundsOf(shape: Shape, measure: Measure): Box {
  switch (shape.kind) {
    case 'rect':
    case 'ellipse':
    case 'blur':
    case 'pixel':
      return shape.box
    case 'arrow':
    case 'line':
      return boxOf(shape.from, shape.to)
    case 'pen':
    case 'marker': {
      const xs = shape.points.map(p => p.x)
      const ys = shape.points.map(p => p.y)
      return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
    }
    default:
      return measure(shape)
  }
}

/** Whether the point is on the shape: on an outline or a line within `reach`, anywhere in a filled one. */
export function onShape(shape: Shape, p: Point, reach: number, measure: Measure): boolean {
  switch (shape.kind) {
    case 'blur':
    case 'pixel':
      return inBox(shape.box, p)
    case 'rect': {
      const { x, y, width, height } = shape.box
      const near = inBox({ x: x - reach, y: y - reach, width: width + 2 * reach, height: height + 2 * reach }, p)
      const within = inBox({ x: x + reach, y: y + reach, width: width - 2 * reach, height: height - 2 * reach }, p)
      return near && !within
    }
    case 'ellipse': {
      const rx = shape.box.width / 2
      const ry = shape.box.height / 2
      if (rx === 0 || ry === 0) return false
      const fx = (p.x - shape.box.x - rx) / rx
      const fy = (p.y - shape.box.y - ry) / ry
      const from = Math.abs(Math.hypot(fx, fy) - 1)
      return from * Math.min(rx, ry) <= reach
    }
    case 'arrow':
    case 'line':
      return distanceToSegment(p, shape.from, shape.to) <= reach
    case 'pen':
    case 'marker':
      return shape.points.some((point, i) => distanceToSegment(p, point, shape.points[i + 1] ?? point) <= reach)
    default:
      return inBox(measure(shape), p)
  }
}

/** The topmost shape under the point. */
export function shapeAt(shapes: readonly Shape[], p: Point, reach: number, measure: Measure): Shape | undefined {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i] as Shape
    if (onShape(shape, p, reach, measure)) return shape
  }
  return undefined
}

export function moved(shape: Shape, dx: number, dy: number): Shape {
  const by = (p: Point) => ({ x: p.x + dx, y: p.y + dy })
  switch (shape.kind) {
    case 'rect':
    case 'ellipse':
    case 'blur':
    case 'pixel':
      return { ...shape, box: { ...shape.box, x: shape.box.x + dx, y: shape.box.y + dy } }
    case 'arrow':
    case 'line':
      return { ...shape, from: by(shape.from), to: by(shape.to) }
    case 'pen':
    case 'marker':
      return { ...shape, points: shape.points.map(by) }
    default:
      return { ...shape, at: by(shape.at) }
  }
}

/** A number's place among the numbers, so removing one renumbers the rest. */
export function stepNumber(shapes: readonly Shape[], id: number): number {
  return shapes.filter(s => s.kind === 'step').findIndex(s => s.id === id) + 1
}

/** Whether a shape, just drawn, is worth keeping: a slip of the mouse is not. */
export function worthKeeping(shape: Shape): boolean {
  switch (shape.kind) {
    case 'rect':
    case 'ellipse':
    case 'blur':
    case 'pixel':
      return shape.box.width >= MIN_FRAME && shape.box.height >= MIN_FRAME
    case 'arrow':
    case 'line':
      return Math.hypot(shape.to.x - shape.from.x, shape.to.y - shape.from.y) >= MIN_FRAME
    case 'pen':
    case 'marker':
      return shape.points.length > 1
    case 'text':
      return shape.text.trim() !== ''
    default:
      return true
  }
}

/** A saved picture's or video's name; `n` over one when that second has one already. */
export function shotFileName(when: Date, n = 1, extension = 'png'): string {
  const two = (value: number) => String(value).padStart(2, '0')
  const date = `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}`
  const time = `${two(when.getHours())}-${two(when.getMinutes())}-${two(when.getSeconds())}`
  return `Kryakl ${date} ${time}${n > 1 ? ` (${n})` : ''}.${extension}`
}

// ---------------------------------------------------------------- the bar

/**
 * Where the bar goes (CSS pixels): under the frame, above it when there is no
 * room below, inside at its bottom when there is none above either (a frame as
 * tall as the screen); centred on the frame and kept on the screen.
 */
export function barPlace(frame: Box, screen: { width: number; height: number }, bar: { width: number; height: number }, gap: number): { x: number; y: number; inside: boolean } {
  const centred = frame.x + frame.width / 2 - bar.width / 2
  const x = Math.round(Math.max(gap, Math.min(centred, screen.width - bar.width - gap)))
  const below = frame.y + frame.height + gap
  if (below + bar.height + gap <= screen.height) return { x, y: Math.round(below), inside: false }
  const above = frame.y - gap - bar.height
  if (above >= gap) return { x, y: Math.round(above), inside: false }
  return { x, y: Math.round(Math.max(gap, Math.min(frame.y + frame.height, screen.height) - bar.height - gap * 2)), inside: true }
}
