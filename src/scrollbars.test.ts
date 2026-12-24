import { describe, expect, it } from 'vitest'

import { withoutScrollbars, type PixelAt } from './scrollbars'
import type { Box } from './shotmodel'

type Rect = [x: number, y: number, width: number, height: number, color: number]

/** A screen drawn from rectangles, the later over the earlier. */
const screenOf = (rects: Rect[]): PixelAt => (x, y) => {
  for (let i = rects.length - 1; i >= 0; i--) {
    const [left, top, width, height, color] = rects[i]!
    if (x >= left && y >= top && x < left + width && y < top + height) return color
  }
  return -1
}

const page: Box = { x: 100, y: 50, width: 1000, height: 800 }
const inside: Rect[] = [
  [0, 0, 1400, 1000, 0x202020],
  [100, 50, 1000, 800, 0xffffff],
  [140, 90, 960, 60, 0x101010],
  [500, 300, 600, 120, 0x88aa22],
]

/** Bars as Chrome draws them: a band, arrows at its ends, a thumb in from both sides; the corner between them. */
const bars = (size: number, inset: number, track: number, thumb: number, which: 'both' | 'right' | 'bottom' = 'both'): Rect[] => {
  const right = page.x + page.width - size
  const bottom = page.y + page.height - size
  const tall = page.height - (which === 'both' ? size : 0)
  const wide = page.width - (which === 'both' ? size : 0)
  const vertical: Rect[] = [
    [right, page.y, size, tall, track],
    [right + 5, page.y + 5, size - 10, 4, thumb],
    [right + 5, page.y + tall - 9, size - 10, 4, thumb],
    [right + inset, page.y + 120, size - inset * 2, 200, thumb],
  ]
  const horizontal: Rect[] = [
    [page.x, bottom, wide, size, track],
    [page.x + 5, bottom + 5, 4, size - 10, thumb],
    [page.x + wide - 9, bottom + 5, 4, size - 10, thumb],
    [page.x + size + 2, bottom + inset, 700, size - inset * 2, thumb],
  ]
  const corner: Rect[] = which === 'both' ? [[right, bottom, size, size, 0xdcdcdc]] : []
  return [...(which === 'bottom' ? [] : vertical), ...(which === 'right' ? [] : horizontal), ...corner]
}

describe('withoutScrollbars', () => {
  it('takes both bars off, dark and light, at every scaling', () => {
    for (const [size, inset] of [[15, 3], [15, 2], [17, 5], [19, 4], [23, 4], [30, 6], [45, 9]] as const) {
      for (const [track, thumb] of [[0x2c2c2c, 0x9f9f9f], [0xfcfcfc, 0x8b8b8b], [0xf1f1f1, 0xc1c1c1]] as const) {
        const at = screenOf([...inside, ...bars(size, inset, track, thumb)])
        expect(withoutScrollbars(page, at), `${size} ${inset} ${track.toString(16)}`).toEqual({ ...page, width: 1000 - size, height: 800 - size })
      }
    }
  })

  it('takes the one that is there', () => {
    expect(withoutScrollbars(page, screenOf([...inside, ...bars(15, 3, 0x2c2c2c, 0x9f9f9f, 'right')]))).toEqual({ ...page, width: 985 })
    expect(withoutScrollbars(page, screenOf([...inside, ...bars(15, 3, 0x2c2c2c, 0x9f9f9f, 'bottom')]))).toEqual({ ...page, height: 785 })
  })

  it('finds the smallest thumb, at the very top of a long page', () => {
    const at = screenOf([...inside, [1085, 50, 15, 800, 0x2c2c2c], [1088, 65, 9, 17, 0x9f9f9f]])
    expect(withoutScrollbars(page, at)).toEqual({ ...page, width: 985 })
  })

  it('allows a page box a pixel wider than the page', () => {
    const at = screenOf([...inside, ...bars(15, 3, 0x2c2c2c, 0x9f9f9f, 'right')])
    expect(withoutScrollbars({ ...page, width: 1001 }, at)).toEqual({ ...page, width: 985 })
  })

  it('leaves a page with no bars as it is', () => {
    expect(withoutScrollbars(page, screenOf(inside))).toEqual(page)
    // A bar that a page draws under its own header is not at the page's edge from top to bottom.
    expect(withoutScrollbars(page, screenOf([...inside, [1085, 250, 15, 600, 0xf1f1f1], [1087, 300, 11, 200, 0xc1c1c1]]))).toEqual(page)
    // Another window over the bar.
    expect(withoutScrollbars(page, screenOf([...inside, ...bars(15, 3, 0x2c2c2c, 0x9f9f9f, 'right'), [900, 400, 400, 200, 0x335577]]))).toEqual(page)
    // A page all one colour, and a photo to its edge.
    expect(withoutScrollbars(page, () => 0xffffff)).toEqual(page)
    expect(withoutScrollbars(page, (x, y) => ((x * 7919 + y * 104729) >>> 0) & 0xffffff)).toEqual(page)
  })
})
