import { describe, expect, it } from 'vitest'
import { bounds, combineInto, createMask, feather, fillPolygon, fillRect, floodSelect, invert, isEmpty, morph, stampCircle, strokeSegment, cropMask } from '@core/mask'

const count = (m: { data: Uint8Array }, pred = (v: number) => v > 0) => m.data.reduce((a, v) => a + (pred(v) ? 1 : 0), 0)

describe('mask basics', () => {
  it('rect fill and bounds', () => {
    const m = createMask(100, 80)
    expect(isEmpty(m)).toBe(true)
    fillRect(m, { x: 10, y: 20, w: 30, h: 15 })
    expect(bounds(m)).toEqual({ x: 10, y: 20, w: 30, h: 15 })
    expect(count(m)).toBe(30 * 15)
  })
  it('add and subtract combine', () => {
    const a = createMask(50, 50), b = createMask(50, 50)
    fillRect(a, { x: 0, y: 0, w: 30, h: 30 })
    fillRect(b, { x: 20, y: 20, w: 30, h: 30 })
    const u = createMask(50, 50)
    combineInto(u, a, 'add'); combineInto(u, b, 'add')
    expect(count(u)).toBe(30 * 30 + 30 * 30 - 10 * 10)
    combineInto(u, b, 'subtract')
    expect(count(u)).toBe(30 * 30 - 10 * 10)
    combineInto(u, b, 'replace')
    expect(count(u)).toBe(900)
  })
  it('invert is its own inverse', () => {
    const m = createMask(20, 20); fillRect(m, { x: 5, y: 5, w: 5, h: 5 })
    const before = m.data.slice(); invert(m); invert(m)
    expect(Array.from(m.data)).toEqual(Array.from(before))
  })
  it('polygon rasterises a triangle with the right area', () => {
    const m = createMask(200, 200)
    fillPolygon(m, [{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 10, y: 110 }])
    const area = m.data.reduce((a, v) => a + v / 255, 0)
    expect(area).toBeGreaterThan(4900); expect(area).toBeLessThan(5100)
  })
  it('brush stamps a disc and strokes leave no gaps', () => {
    const m = createMask(200, 100)
    stampCircle(m, 50, 50, 10, 'add')
    const area = m.data.reduce((a, v) => a + v / 255, 0)
    expect(area).toBeGreaterThan(Math.PI * 100 * 0.95); expect(area).toBeLessThan(Math.PI * 100 * 1.05)
    const s = createMask(300, 40)
    strokeSegment(s, 10, 20, 290, 20, 6, 'add')
    for (let x = 10; x <= 290; x++) expect(s.data[20 * 300 + x], `x=${x}`).toBe(255)
    strokeSegment(s, 100, 20, 200, 20, 20, 'subtract')
    expect(s.data[20 * 300 + 150]).toBe(0)
  })
  it('crops', () => {
    const m = createMask(50, 50); fillRect(m, { x: 10, y: 10, w: 10, h: 10 })
    const c = cropMask(m, { x: 5, y: 5, w: 20, h: 20 })
    expect(bounds(c)).toEqual({ x: 5, y: 5, w: 10, h: 10 })
  })
})

describe('grow, shrink, feather', () => {
  it('grow by n widens a rect by n on every side, shrink undoes it', () => {
    const m = createMask(120, 120); fillRect(m, { x: 40, y: 40, w: 40, h: 40 })
    morph(m, 8)
    const g = bounds(m, 127)!
    expect(g).toEqual({ x: 32, y: 32, w: 56, h: 56 })
    morph(m, -8)
    const b = bounds(m, 127)!
    expect(Math.abs(b.x - 40)).toBeLessThanOrEqual(1); expect(Math.abs(b.w - 40)).toBeLessThanOrEqual(2) // rounded corners lose a pixel at most
  })
  it('grow rounds the corners', () => {
    const m = createMask(100, 100); fillRect(m, { x: 40, y: 40, w: 20, h: 20 })
    morph(m, 10)
    expect(m.data[31 * 100 + 31]).toBeLessThan(255) // corner of the square would be full
    expect(m.data[50 * 100 + 31]).toBe(255)
  })
  it('shrink of a selection touching the border keeps the border edge', () => {
    const m = createMask(50, 50); fillRect(m, { x: 0, y: 0, w: 50, h: 25 })
    morph(m, -5)
    expect(m.data[0]).toBe(255)
    expect(m.data[22 * 50 + 10]).toBe(0)
    expect(m.data[10 * 50 + 10]).toBe(255)
  })
  it('feather fades smoothly and is exactly zero beyond its reach', () => {
    const m = createMask(200, 200); fillRect(m, { x: 80, y: 80, w: 40, h: 40 })
    const f = feather(m, 12)
    expect(f.data[100 * 200 + 100]).toBe(255)
    expect(f.data[100 * 200 + 79]).toBeGreaterThan(0)
    // monotonic fall-off outward along a row
    let prev = 255
    for (let x = 100; x >= 40; x--) { const v = f.data[100 * 200 + x]; expect(v).toBeLessThanOrEqual(prev); prev = v }
    // far outside the feather reach nothing is touched
    for (let x = 0; x < 60; x++) expect(f.data[100 * 200 + x]).toBe(0)
  })
  it('feather 0 returns an identical mask', () => {
    const m = createMask(30, 30); fillRect(m, { x: 5, y: 5, w: 10, h: 10 })
    expect(Array.from(feather(m, 0).data)).toEqual(Array.from(m.data))
  })
})

describe('flood select', () => {
  it('fills a region within tolerance and stops at an edge', () => {
    const w = 60, h = 40, px = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) { const left = (i % w) < 30; px[i * 4] = left ? 200 : 20; px[i * 4 + 1] = left ? 200 : 20; px[i * 4 + 2] = 200; px[i * 4 + 3] = 255 }
    const m = floodSelect(px, w, h, 5, 5, 10)
    expect(count(m)).toBe(30 * 40)
    expect(floodSelect(px, w, h, 5, 5, 250).data.every((v) => v === 255)).toBe(true)
  })
})
