import { describe, expect, it } from 'vitest'
import { describePlan, placeOriginal, planOutpaint, tileMasks, windowFor, type Expand } from '@core/outpaint'
import { createMask, fillRect } from '@core/mask'
import { isLegalSize } from '@core/size'

const e = (w: number, h: number, ax: Expand['ax'] = 'center', ay: Expand['ay'] = 'middle'): Expand => ({ w, h, ax, ay })

describe('placeOriginal', () => {
  it('anchors left, centre, right, top and bottom', () => {
    expect(placeOriginal(1000, 600, e(1600, 900, 'left', 'top'))).toEqual({ x: 0, y: 0 })
    expect(placeOriginal(1000, 600, e(1600, 900, 'center', 'middle'))).toEqual({ x: 300, y: 150 })
    expect(placeOriginal(1000, 600, e(1600, 900, 'right', 'bottom'))).toEqual({ x: 600, y: 300 })
  })
  it('keeps a custom position inside the canvas', () => {
    expect(placeOriginal(1000, 600, { ...e(1600, 900), custom: { x: 9999, y: -50 } })).toEqual({ x: 600, y: 0 })
  })
})

describe('planOutpaint', () => {
  it('1080x1080 into 1920x1080 centred is two passes: left, then right', () => {
    const p = planOutpaint(1080, 1080, e(1920, 1080))
    expect(p.tiles.map((t) => t.side)).toEqual(['left', 'right'])
    expect(describePlan(p)).toBe('Two passes: left, then right.')
    expect(p.tiles[0].fill).toEqual({ x: 0, y: 0, w: 420, h: 1080 })
    expect(p.tiles[1].fill).toEqual({ x: 1500, y: 0, w: 420, h: 1080 })
  })
  it('fills exactly the new area, with no gaps or overlaps, for many shapes', () => {
    for (const [ow, oh, w, h, ax, ay] of [[800, 600, 1500, 700, 'center', 'middle'], [500, 500, 4000, 3000, 'left', 'top'], [640, 480, 641, 481, 'right', 'bottom'], [300, 900, 3000, 900, 'center', 'middle']] as const) {
      const p = planOutpaint(ow, oh, e(w, h, ax, ay), { maxFill: 512 })
      const cover = createMask(w, h)
      fillRect(cover, p.original, 1)
      for (const t of p.tiles) {
        for (let y = t.fill.y; y < t.fill.y + t.fill.h; y++) for (let x = t.fill.x; x < t.fill.x + t.fill.w; x++) cover.data[y * w + x]++
        expect(t.fill.w).toBeLessThanOrEqual(512)
        expect(t.fill.h).toBeLessThanOrEqual(512)
      }
      expect(cover.data.every((v) => v === 1), `${ow}x${oh} -> ${w}x${h}`).toBe(true)
    }
  })
  it('works outwards so each pass sees finished pixels', () => {
    const p = planOutpaint(500, 500, e(500, 2000, 'center', 'bottom'), { maxFill: 512 })
    const ys = p.tiles.map((t) => t.fill.y)
    expect(ys).toEqual([...ys].sort((a, b) => b - a)) // top strip: nearest the original first
  })
  it('does nothing when the target equals the image', () => {
    const p = planOutpaint(640, 480, e(640, 480))
    expect(p.tiles).toHaveLength(0)
    expect(describePlan(p)).toMatch(/Nothing to fill/)
  })
})

describe('planOutpaint depth', () => {
  it('splits a deep extension into shallower passes so each sees plenty of real picture', () => {
    const p = planOutpaint(1024, 1024, e(1024, 2560, 'center', 'bottom'))
    const topPasses = p.tiles.filter((t) => t.side === 'top')
    expect(topPasses.length).toBe(3) // 1536 new rows at most 640 deep
    for (const t of topPasses) expect(t.fill.h).toBeLessThanOrEqual(640)
    expect(topPasses[0].fill.y + topPasses[0].fill.h).toBe(1536) // the first pass is the one beside the original
  })
  it('keeps a shallow extension to one pass', () => {
    expect(planOutpaint(1024, 1024, e(1024, 1536, 'center', 'bottom')).tiles).toHaveLength(1)
  })
})

describe('windowFor', () => {
  it('shows the model real picture beside the new area, not just the blend band', () => {
    const w = windowFor({ x: 1500, y: 0, w: 420, h: 1080 }, 1920, 1080)
    expect(w.rect).toEqual({ x: 988, y: 0, w: 932, h: 1080 }) // 512 px of context, clipped to the canvas
    expect(w.rect.x + w.rect.w).toBe(1920)
    expect(w.fit.request.w * w.fit.request.h).toBeGreaterThanOrEqual(655360)
  })
  it('can be limited to the blend band', () => {
    const w = windowFor({ x: 1500, y: 0, w: 420, h: 1080 }, 1920, 1080, 96, 96)
    expect(w.rect).toEqual({ x: 1314, y: 0, w: 606, h: 1080 }) // 96 overlap, then grown to reach the minimum pixel count
    expect(w.fit.request.w * w.fit.request.h).toBeGreaterThanOrEqual(655360)
  })
  it('grows slim strips so the shape stays within 3:1 without leaving the canvas', () => {
    const w = windowFor({ x: 0, y: 0, w: 60, h: 1200 }, 3000, 1200)
    expect(w.rect.h / w.rect.w).toBeLessThanOrEqual(3.01)
    expect(w.rect.x).toBeGreaterThanOrEqual(0)
    expect(w.rect.x + w.rect.w).toBeLessThanOrEqual(3000)
    expect(isLegalSize(w.fit.request.w, w.fit.request.h)).toBe(true)
  })
  it('stays inside a canvas smaller than the minimum window', () => {
    const w = windowFor({ x: 100, y: 0, w: 100, h: 300 }, 400, 300)
    expect(w.rect).toEqual({ x: 0, y: 0, w: 400, h: 300 }) // grows to the whole canvas; the API request is then scaled up
  })
})

describe('tileMasks', () => {
  it('fills the new area fully, feathers only the overlap, and leaves the rest of the original alone', () => {
    const known = createMask(800, 400)
    fillRect(known, { x: 300, y: 0, w: 500, h: 400 }) // original on the right, new area on the left
    const fill = { x: 0, y: 0, w: 300, h: 400 }
    const win = { x: 0, y: 0, w: 450, h: 400 }
    const { alpha, regenerate } = tileMasks(win, fill, known, 96)
    const at = (m: typeof alpha, x: number, y: number) => m.data[y * win.w + x]
    expect(at(alpha, 10, 200)).toBe(255)
    expect(at(alpha, 299, 200)).toBe(255)
    expect(at(alpha, 300, 200)).toBeGreaterThan(240) // first known pixel: almost fully the result
    let prev = 255
    for (let x = 300; x < 396; x++) { const v = at(alpha, x, 200); expect(v).toBeLessThanOrEqual(prev); prev = v }
    expect(at(alpha, 396, 200)).toBe(0)
    expect(at(alpha, 440, 200)).toBe(0) // original beyond the overlap is untouched
    expect(at(regenerate, 350, 200)).toBe(255)
    expect(at(regenerate, 440, 200)).toBe(0)
  })
  it('does not write pixels that belong to a later pass', () => {
    const known = createMask(600, 300)
    fillRect(known, { x: 200, y: 0, w: 200, h: 300 }) // only the middle is known so far
    const fill = { x: 0, y: 0, w: 200, h: 300 }
    const { alpha, regenerate } = tileMasks({ x: 0, y: 0, w: 500, h: 300 }, fill, known, 96)
    expect(alpha.data[100 * 500 + 450]).toBe(0) // unknown, not in this pass
    expect(regenerate.data[100 * 500 + 450]).toBe(255) // but the model is asked to fill it
  })
})
