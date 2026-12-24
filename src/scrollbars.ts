// A page taken without its scrollbars (2026-12-24, the owner: "чтобы забиралось
// окно без скроллов у браузера"). Browsers do not name the page's own bars to
// screen readers, so they are read from the frozen screen: a band along the
// right or the bottom edge, all of one colour (the track), with a thumb of
// another in its middle. The thumb sits the same way in from both sides of the
// band, which tells the band's width at any scaling. Anything less sure is left
// alone: a bar kept is an edge to drag, a piece of the page cut off is a loss.

import type { Box } from './shotmodel'

/** The colour of a pixel of the screen, 0xRRGGBB in any order of the three; -1 where no monitor is. */
export type PixelAt = (x: number, y: number) => number

/** Chrome's is 15 pixels at 100 %, Firefox's 17: up to 300 % of them. */
const WIDEST = 54
const NARROWEST = 8
/** A page smaller than this has no room for a bar worth cutting. */
const SHORTEST = 80
/** The page's box can be a pixel or two wider than what is drawn, after rounding. */
const MOST_SKIP = 2
/** The straight part of a thumb, at least. */
const SHORT_THUMB = 6

const same = (a: number, b: number): boolean =>
  a === b || (a >= 0 && b >= 0 && Math.abs((a >> 16) - (b >> 16)) <= 2 && Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) <= 2 && Math.abs((a & 255) - (b & 255)) <= 2)

/** `box` without the vertical bar at its right edge and the horizontal one at its bottom, those that are there. */
export function withoutScrollbars(box: Box, at: PixelAt): Box {
  const right = box.x + box.width - 1
  const bottom = box.y + box.height - 1
  const across = barAt((along, depth) => at(right - depth, box.y + along), box.height, box.width)
  const down = barAt((along, depth) => at(box.x + along, bottom - depth), box.width, box.height)
  return { ...box, width: box.width - across, height: box.height - down }
}

/** How many pixels a bar takes at an edge, 0 for none. `read`: a pixel by its place along the edge and how deep in from it. */
function barAt(read: (along: number, depth: number) => number, length: number, room: number): number {
  if (length < SHORTEST || room < SHORTEST) return 0
  for (let skip = 0; skip <= MOST_SKIP; skip++) {
    const found = barFrom(read, length, skip)
    if (found) return found
  }
  return 0
}

function barFrom(read: (along: number, depth: number) => number, length: number, skip: number): number {
  const track = commonest(read, length, skip)
  if (track < 0) return 0
  const thumb = thumbOf(read, length, skip, track)
  if (!thumb) return 0
  const inset = thumb.from - skip
  const width = thumb.to + inset
  if (width - skip < NARROWEST || width > WIDEST) return 0
  // Arrows at both ends, and at the far one the corner where the two bars meet; the thumb's round ends.
  const first = width + 4
  const last = length - width * 2 - 6
  const plain = (depth: number, besideThumb: boolean): boolean => {
    for (let along = first; along < last; along++) {
      if (besideThumb && along >= thumb.start - width && along < thumb.end + width) continue
      if (!same(read(along, depth), track)) return false
    }
    return true
  }
  for (let depth = skip; depth < thumb.from; depth++) if (!plain(depth, false)) return 0
  for (let depth = thumb.from; depth < thumb.to; depth++) if (!plain(depth, true)) return 0
  let margin = 0
  while (margin <= inset && plain(thumb.to + margin, false)) margin++
  if (margin < Math.max(1, inset - 1)) return 0
  // At 125 % and the like one side can be a pixel wider: taken only when the page plainly begins after it.
  if (margin > inset && plain(thumb.to + margin, false)) margin = inset
  return thumb.to + margin
}

/** The colour most of the edge has; -1 when no colour has most of it. */
function commonest(read: (along: number, depth: number) => number, length: number, depth: number): number {
  const counts = new Map<number, number>()
  for (let along = 0; along < length; along++) {
    const color = read(along, depth)
    counts.set(color, (counts.get(color) ?? 0) + 1)
  }
  const [color, count] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))
  return count > length / 2 ? color : -1
}

type Thumb = { start: number; end: number; from: number; to: number }

/** The longest stretch along the edge where one plain colour lies at the same depths, the track on both sides of it. */
function thumbOf(read: (along: number, depth: number) => number, length: number, skip: number, track: number): Thumb | undefined {
  let best: Thumb | undefined
  let now: (Thumb & { color: number }) | undefined
  for (let along = 0; along < length; along++) {
    let from = skip
    while (from < WIDEST && same(read(along, from), track)) from++
    let to = from
    while (to < WIDEST && !same(read(along, to), track)) to++
    const color = read(along, (from + to) >> 1)
    let whole = from > skip && to < WIDEST && to - from >= 3
    // Its two edges may be blended with the track.
    for (let depth = from + 1; whole && depth < to - 1; depth++) whole = same(read(along, depth), color)
    if (!whole) {
      now = undefined
      continue
    }
    if (now && now.from === from && now.to === to && same(now.color, color)) now.end = along + 1
    else now = { start: along, end: along + 1, from, to, color }
    if (now.end - now.start >= SHORT_THUMB && (!best || now.end - now.start > best.end - best.start)) best = now
  }
  return best && { start: best.start, end: best.end, from: best.from, to: best.to }
}
