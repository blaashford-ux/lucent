import { describe, expect, it } from 'vitest'
import { estimateShift } from '@core/align'

function textured(w: number, h: number, shiftX = 0, shiftY = 0) {
  const d = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x + shiftX, sy = y + shiftY
    const v = 128 + 90 * Math.sin(sx / 7) * Math.cos(sy / 11) + 30 * Math.sin((sx + sy) / 3)
    const o = (y * w + x) * 4
    d[o] = d[o + 1] = d[o + 2] = Math.max(0, Math.min(255, v)); d[o + 3] = 255
  }
  return d
}

describe('estimateShift', () => {
  const w = 320, h = 240
  const orig = textured(w, h)
  it('finds a translation', () => {
    // result(x,y) = orig(x - 5, y + 3)  =>  orig(x', y') = result(x' + 5, y' - 3)
    const res = textured(w, h, -5, 3)
    const s = estimateShift({ rgba: orig, w, h }, { rgba: res, w, h })
    expect([s.dx, s.dy]).toEqual([5, -3])
  })
  it('returns zero for identical images', () => {
    expect(estimateShift({ rgba: orig, w, h }, { rgba: orig, w, h })).toMatchObject({ dx: 0, dy: 0 })
  })
  it('returns zero when the images are unrelated', () => {
    const noise = new Uint8Array(w * h * 4)
    let s = 3
    for (let i = 0; i < noise.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; noise[i] = i % 4 === 3 ? 255 : s >>> 24 }
    expect(estimateShift({ rgba: orig, w, h }, { rgba: noise, w, h })).toMatchObject({ dx: 0, dy: 0 })
  })
})
