// Where the card opens: just below and to the right of the pointer, turned to
// the other side of it where the screen ends, and never outside the screen's
// work area (the taskbar excluded).

export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; width: number; height: number }

const OFFSET = 14

export function placeNear(point: Point, size: { width: number; height: number }, area: Rect): Rect {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  let x = point.x + OFFSET
  let y = point.y + OFFSET
  if (x + width > area.x + area.width) x = point.x - OFFSET - width
  if (y + height > area.y + area.height) y = point.y - OFFSET - height
  x = Math.min(Math.max(x, area.x), area.x + area.width - width)
  y = Math.min(Math.max(y, area.y), area.y + area.height - height)
  return { x: Math.round(x), y: Math.round(y), width, height }
}

const LAYOUT_BADGE_GAP = 4
/** A field taller than this is a page of text: its corner says little of where the cursor is. */
const LINE_FIELD = 90

/**
 * The layout badge: under the text cursor; with none named, under the start of
 * a field of a line or three, and in a taller one by the pointer when it is
 * there (a click), else inside its top left corner; with no field either, by
 * the pointer. Over the text instead where the screen ends (a chat's field at
 * the bottom), never on it, and never outside the work area.
 */
export function placeLayoutBadge(at: { caret?: { x: number; top: number; bottom: number }; box?: Rect; pointer: Point }, size: { width: number; height: number }, area: Rect): Rect {
  const { caret, box, pointer } = at
  const inside = !!box && pointer.x >= box.x && pointer.x < box.x + box.width && pointer.y >= box.y && pointer.y < box.y + box.height
  let line = { x: pointer.x + OFFSET, top: pointer.y, bottom: pointer.y + 16 }
  if (caret) line = caret
  else if (box && box.height <= LINE_FIELD) line = { x: box.x, top: box.y, bottom: box.y + box.height }
  else if (box && !inside) line = { x: box.x + LAYOUT_BADGE_GAP, top: box.y, bottom: box.y }
  let y = line.bottom + LAYOUT_BADGE_GAP
  if (y + size.height > area.y + area.height) y = line.top - LAYOUT_BADGE_GAP - size.height
  const x = Math.min(Math.max(line.x, area.x), area.x + area.width - size.width)
  y = Math.min(Math.max(y, area.y), area.y + area.height - size.height)
  return { x: Math.round(x), y: Math.round(y), width: size.width, height: size.height }
}

const MENU_GAP = 8
/** The menu starts a little left of the text cursor, so its letters stand under the text. */
const MENU_LEFT = 12

/**
 * Kryakl's menu: under the text cursor (`top` to `bottom`, at `x`; the pointer
 * has them equal), over it where the screen ends, never outside the work area.
 */
export function placeMenu(at: { x: number; top: number; bottom: number }, size: { width: number; height: number }, area: Rect): Rect {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  const right = area.x + area.width
  const bottom = area.y + area.height
  const x = Math.min(Math.max(at.x - MENU_LEFT, area.x), right - width)
  let y = at.bottom + MENU_GAP
  if (y + height > bottom) y = at.top - MENU_GAP - height
  y = Math.min(Math.max(y, area.y), bottom - height)
  return { x: Math.round(x), y: Math.round(y), width, height }
}

/**
 * How far above (or below) the pointer's line a translation over the selection
 * stands: the pointer is somewhere in a line of text, so half a line of large
 * text (16 px) and a gap.
 */
export const TIP_CLEAR = 22

/**
 * A translation over the selection: centred over where the mouse went down and
 * up, its bottom TIP_CLEAR above the higher of the two (the selection's first
 * line); under the lower one where the screen ends above; never outside the work area.
 */
export function placeTip(from: Point, to: Point, size: { width: number; height: number }, area: Rect): Rect {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  const right = area.x + area.width
  const bottom = area.y + area.height
  const x = Math.min(Math.max((from.x + to.x) / 2 - width / 2, area.x), right - width)
  let y = Math.min(from.y, to.y) - TIP_CLEAR - height
  if (y < area.y) y = Math.max(from.y, to.y) + TIP_CLEAR
  y = Math.min(Math.max(y, area.y), bottom - height)
  return { x: Math.round(x), y: Math.round(y), width, height }
}

/** The card grew or shrank: it keeps its top unless the screen ends, then moves up. */
export function resize(bounds: Rect, height: number, area: Rect): Rect {
  const h = Math.min(height, area.height)
  const y = Math.min(bounds.y, area.y + area.height - h)
  return { ...bounds, y: Math.max(y, area.y), height: h }
}

/** The dictation badge's gap above the work area's bottom edge, with no offset of the person's. */
export const BADGE_GAP = 12

/**
 * The dictation badge: its bottom centre at the work area's bottom centre
 * (BADGE_GAP above it) moved by the person's offset, and never outside the
 * work area, so an offset kept from a larger screen still shows.
 */
export function placeBadge(offset: { dx: number; dy: number }, size: { width: number; height: number }, area: Rect): Rect {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  const x = area.x + area.width / 2 + offset.dx - width / 2
  const y = area.y + area.height - BADGE_GAP + offset.dy - height
  return {
    x: Math.round(Math.min(Math.max(x, area.x), area.x + area.width - width)),
    y: Math.round(Math.min(Math.max(y, area.y), area.y + area.height - height)),
    width,
    height,
  }
}

/** Where a window flying from `from` to `to` is at `progress` (0…1): it sets off slowly and speeds up, as a thing falling in. */
export function flightPoint(from: { x: number; y: number }, to: { x: number; y: number }, progress: number): { x: number; y: number } {
  const eased = Math.min(1, Math.max(0, progress)) ** 2
  return { x: Math.round(from.x + (to.x - from.x) * eased), y: Math.round(from.y + (to.y - from.y) * eased) }
}

/** The offset a badge dropped at `bounds` keeps: placeBadge's in reverse. */
export function badgeOffset(bounds: Rect, area: Rect): { dx: number; dy: number } {
  return {
    dx: Math.round(bounds.x + bounds.width / 2 - (area.x + area.width / 2)),
    dy: Math.round(bounds.y + bounds.height - (area.y + area.height - BADGE_GAP)),
  }
}
