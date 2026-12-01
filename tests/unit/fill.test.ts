import { describe, expect, it } from 'vitest'
import { fillNearest, nearestKnown } from '@core/fill'

describe('nearestKnown', () => {
  it('matches brute force on random shapes', () => {
    const w = 37, h = 29
    let s = 5
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
    const known = new Uint8Array(w * h)
    for (let i = 0; i < known.length; i++) known[i] = rnd() < 0.04 ? 1 : 0
    const src = nearestKnown(known, w, h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let best = Infinity
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (known[j * w + i]) best = Math.min(best, (i - x) ** 2 + (j - y) ** 2)
      const p = src[y * w + x]
      expect((p % w - x) ** 2 + (Math.floor(p / w) - y) ** 2, `${x},${y}`).toBe(best)
    }
  })
  it('returns -1 when nothing is known', () => {
    expect(Array.from(nearestKnown(new Uint8Array(6), 3, 2))).toEqual([-1, -1, -1, -1, -1, -1])
  })
})

describe('fillNearest', () => {
  it('replicates edges and keeps known pixels exactly', () => {
    const w = 6, h = 3
    const px = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 2; x < 4; x++) px.set([x * 50, y * 40, 7, 255], (y * w + x) * 4)
    const { data, unknown } = fillNearest(px, w, h)
    expect(Array.from(data.slice((1 * w + 0) * 4, (1 * w + 0) * 4 + 4))).toEqual([100, 40, 7, 255])
    expect(Array.from(data.slice((1 * w + 5) * 4, (1 * w + 5) * 4 + 4))).toEqual([150, 40, 7, 255])
    expect(Array.from(data.slice((2 * w + 2) * 4, (2 * w + 2) * 4 + 4))).toEqual(Array.from(px.slice((2 * w + 2) * 4, (2 * w + 2) * 4 + 4)))
    expect(unknown[0]).toBe(255)
    expect(unknown[2]).toBe(0)
  })
})
