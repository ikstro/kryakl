import { describe, expect, test } from 'vitest'

import { badgeOffset, flightPoint, placeBadge, placeLayoutBadge, placeNear, placeTip, resize, TIP_CLEAR } from './placement'

const area = { x: 0, y: 0, width: 1920, height: 1040 }
const size = { width: 440, height: 200 }

describe('placeNear', () => {
  test('below and to the right of the pointer', () => {
    expect(placeNear({ x: 100, y: 100 }, size, area)).toEqual({ x: 114, y: 114, width: 440, height: 200 })
  })

  test('turns to the left and above near the screen edges', () => {
    expect(placeNear({ x: 1800, y: 1000 }, size, area)).toEqual({ x: 1346, y: 786, width: 440, height: 200 })
  })

  test('stays on a second screen that starts left of the first', () => {
    const left = { x: -1280, y: 0, width: 1280, height: 1000 }
    expect(placeNear({ x: -10, y: 10 }, size, left)).toEqual({ x: -464, y: 24, width: 440, height: 200 })
  })
})

describe('resize', () => {
  test('keeps the top while it fits, moves up when it does not', () => {
    expect(resize({ x: 10, y: 100, width: 440, height: 200 }, 300, area).y).toBe(100)
    expect(resize({ x: 10, y: 900, width: 440, height: 200 }, 300, area)).toEqual({ x: 10, y: 740, width: 440, height: 300 })
  })
})

describe('flightPoint', () => {
  const from = { x: 100, y: 200 }
  const to = { x: 500, y: 600 }

  test('goes from one place to the other, slowly at first', () => {
    expect(flightPoint(from, to, 0)).toEqual(from)
    expect(flightPoint(from, to, 1)).toEqual(to)
    expect(flightPoint(from, to, 0.5)).toEqual({ x: 200, y: 300 })
  })

  test('stays between them however late the clock', () => {
    expect(flightPoint(from, to, 1.4)).toEqual(to)
    expect(flightPoint(from, to, -1)).toEqual(from)
  })
})

describe('placeBadge', () => {
  const badge = { width: 360, height: 64 }
  test('bottom centre of the work area, a little above its edge', () => {
    expect(placeBadge({ dx: 0, dy: 0 }, badge, area)).toEqual({ x: 780, y: 964, width: 360, height: 64 })
  })
  test('moved by the offset, and the offset comes back from where it was dropped', () => {
    const second = { x: 1920, y: 0, width: 2560, height: 1400 }
    const at = placeBadge({ dx: -300, dy: -200 }, badge, second)
    expect(badgeOffset(at, second)).toEqual({ dx: -300, dy: -200 })
  })
  test('kept inside a smaller screen', () => {
    expect(placeBadge({ dx: 5000, dy: 300 }, badge, area)).toEqual({ x: 1560, y: 976, width: 360, height: 64 })
  })
})

describe('placeTip', () => {
  const tip = { width: 300, height: 60 }

  test('centred above the selection, clear of its first line', () => {
    expect(placeTip({ x: 400, y: 500 }, { x: 600, y: 500 }, tip, area)).toEqual({ x: 350, y: 500 - TIP_CLEAR - 60, width: 300, height: 60 })
  })

  test('above the higher point of a selection over several lines, dragged up or down', () => {
    const down = placeTip({ x: 200, y: 300 }, { x: 700, y: 420 }, tip, area)
    const up = placeTip({ x: 700, y: 420 }, { x: 200, y: 300 }, tip, area)
    expect(down).toEqual({ x: 300, y: 300 - TIP_CLEAR - 60, width: 300, height: 60 })
    expect(up).toEqual(down)
  })

  test('under the lower point where the screen ends above', () => {
    expect(placeTip({ x: 400, y: 30 }, { x: 500, y: 70 }, tip, area)).toEqual({ x: 300, y: 70 + TIP_CLEAR, width: 300, height: 60 })
  })

  test('kept inside the work area at its edges, on a screen left of the first too', () => {
    expect(placeTip({ x: 5, y: 500 }, { x: 40, y: 500 }, tip, area).x).toBe(0)
    expect(placeTip({ x: 1900, y: 500 }, { x: 1915, y: 500 }, tip, area).x).toBe(1620)
    const left = { x: -1280, y: 0, width: 1280, height: 1000 }
    expect(placeTip({ x: -1270, y: 500 }, { x: -1200, y: 500 }, tip, left).x).toBe(-1280)
  })

  test('a tip taller than the room above and below sits inside the work area', () => {
    const tall = { width: 300, height: 1000 }
    expect(placeTip({ x: 400, y: 500 }, { x: 600, y: 520 }, tall, area).y).toBe(40)
  })
})

describe('placeLayoutBadge', () => {
  const badge = { width: 36, height: 22 }
  const pointer = { x: 500, y: 500 }

  test('under the text cursor, over it at the bottom of the screen', () => {
    expect(placeLayoutBadge({ caret: { x: 100, top: 100, bottom: 118 }, pointer }, badge, area)).toMatchObject({ x: 100, y: 122 })
    expect(placeLayoutBadge({ caret: { x: 100, top: 1010, bottom: 1028 }, pointer }, badge, area)).toMatchObject({ x: 100, y: 984 })
  })

  test("a field that names no cursor: under a line's start; in a page of text by the pointer there, else its corner", () => {
    expect(placeLayoutBadge({ box: { x: 200, y: 300, width: 400, height: 30 }, pointer }, badge, area)).toMatchObject({ x: 200, y: 334 })
    expect(placeLayoutBadge({ box: { x: 400, y: 300, width: 400, height: 600 }, pointer }, badge, area)).toMatchObject({ x: 514, y: 520 })
    expect(placeLayoutBadge({ box: { x: 900, y: 300, width: 400, height: 600 }, pointer }, badge, area)).toMatchObject({ x: 904, y: 304 })
  })

  test('nothing named: by the pointer, inside the screen', () => {
    expect(placeLayoutBadge({ pointer }, badge, area)).toMatchObject({ x: 514, y: 520 })
    expect(placeLayoutBadge({ pointer: { x: 1919, y: 1039 } }, badge, area)).toMatchObject({ x: 1884, y: 1013 })
  })
})
