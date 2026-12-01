import { describe, expect, it } from 'vitest'
import { apiMaskRgba, buildPatch, colorMatch, compositeAlpha, compositeOver, planInpaint } from '@core/composite'
import { createMask, fillRect } from '@core/mask'
import { isLegalSize } from '@core/size'

describe('planInpaint', () => {
  it('pads the selection by 35% and keeps the crop inside the image', () => {
    const m = createMask(2000, 1500); fillRect(m, { x: 800, y: 600, w: 200, h: 100 })
    const p = planInpaint(m, 2000, 1500)!
    expect(p.selection).toEqual({ x: 800, y: 600, w: 200, h: 100 })
    expect(p.crop).toEqual({ x: 730, y: 565, w: 340, h: 170 })
    expect(isLegalSize(p.fit.request.w, p.fit.request.h)).toBe(true)
  })
  it('clamps at image edges', () => {
    const m = createMask(500, 500); fillRect(m, { x: 0, y: 0, w: 100, h: 100 })
    const p = planInpaint(m, 500, 500)!
    expect(p.crop.x).toBe(0); expect(p.crop.y).toBe(0)
    expect(p.crop.w).toBe(135)
  })
  it('includes the feather in the crop and upscales small crops to a legal size', () => {
    const m = createMask(1000, 1000); fillRect(m, { x: 400, y: 400, w: 50, h: 50 })
    const a = planInpaint(m, 1000, 1000, { featherPx: 0 })!
    const b = planInpaint(m, 1000, 1000, { featherPx: 20 })!
    expect(b.crop.w).toBeGreaterThan(a.crop.w)
    expect(a.fit.request.w * a.fit.request.h).toBeGreaterThanOrEqual(655360)
  })
  it('returns null for an empty selection', () => {
    expect(planInpaint(createMask(10, 10), 10, 10)).toBeNull()
  })
})

describe('masks for the API', () => {
  it('is transparent where the edit goes and opaque elsewhere', () => {
    const m = createMask(4, 1); m.data.set([0, 100, 255, 20])
    const rgba = apiMaskRgba(m)
    expect([rgba[3], rgba[7], rgba[11], rgba[15]]).toEqual([255, 0, 0, 255])
  })
})

describe('patch compositing keeps pixels outside the feathered selection byte-identical', () => {
  it('on a noisy base with a drifting result', () => {
    const w = 300, h = 200
    const base = new Uint8Array(w * h * 4)
    let seed = 7
    for (let i = 0; i < base.length; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; base[i] = i % 4 === 3 ? 255 : seed >>> 24 }
    const result = new Uint8Array(base.length) // the "model" changed EVERYTHING, even outside the mask
    for (let i = 0; i < result.length; i++) result[i] = i % 4 === 3 ? 255 : 255 - base[i]
    const sel = createMask(w, h); fillRect(sel, { x: 100, y: 60, w: 80, h: 60 })
    const alpha = compositeAlpha(sel, { x: 0, y: 0, w, h }, 10)
    const out = compositeOver(base, buildPatch(result, alpha))
    let outside = 0, inside = 0
    for (let i = 0; i < w * h; i++) {
      if (alpha.data[i] === 0) { outside++; for (let c = 0; c < 4; c++) expect(out[i * 4 + c]).toBe(base[i * 4 + c]) }
      if (alpha.data[i] === 255) { inside++; for (let c = 0; c < 3; c++) expect(out[i * 4 + c]).toBe(result[i * 4 + c]) }
    }
    expect(outside).toBeGreaterThan(w * h * 0.5)
    expect(inside).toBeGreaterThan(1000)
  })
})

describe('colorMatch', () => {
  it('removes a global colour cast measured in the untouched context ring', () => {
    const w = 100, h = 100
    const orig = new Uint8Array(w * h * 4), res = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) { const v = 80 + (i % 7) * 10; orig.set([v, v, v, 255], i * 4); res.set([v + 25, v + 10, v - 15, 255], i * 4) }
    const sel = createMask(w, h); fillRect(sel, { x: 40, y: 40, w: 20, h: 20 })
    const r = colorMatch(orig, res, compositeAlpha(sel, { x: 0, y: 0, w, h }, 4))
    expect(r.applied).toBe(true)
    const i = (10 * w + 10) * 4
    for (let c = 0; c < 3; c++) expect(Math.abs(r.data[i + c] - orig[i + c])).toBeLessThanOrEqual(2)
  })
  it('does nothing when there is no context to measure', () => {
    const o = new Uint8Array(16 * 4).fill(100), r = new Uint8Array(16 * 4).fill(150)
    const sel = createMask(4, 4); fillRect(sel, { x: 0, y: 0, w: 4, h: 4 })
    expect(colorMatch(o, r, sel).applied).toBe(false)
  })
})
