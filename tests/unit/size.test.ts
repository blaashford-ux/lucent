import { describe, expect, it } from 'vitest'
import { explainIllegal, fitLegalSize, inchesToPixels, isLegalSize } from '@core/size'

describe('isLegalSize', () => {
  it('accepts the documented example 1600x2560', () => expect(isLegalSize(1600, 2560)).toBe(true))
  it('rejects non multiples of 16', () => expect(isLegalSize(1920, 1080)).toBe(false))
  it('rejects ratio beyond 3:1', () => expect(isLegalSize(3840, 1024)).toBe(false))
  it('rejects too few pixels', () => expect(isLegalSize(512, 512)).toBe(false))
  it('rejects edge over 3840', () => expect(isLegalSize(3856, 2160)).toBe(false))
  it('rejects too many pixels', () => expect(isLegalSize(3840, 2352)).toBe(false))
  it('accepts the max 3840x2160', () => expect(isLegalSize(3840, 2160)).toBe(true))
  it('explains why', () => {
    expect(explainIllegal(1920, 1080)).toMatch(/multiples of 16/)
    expect(explainIllegal(512, 512)).toMatch(/at least/)
    expect(explainIllegal(1600, 2560)).toBe('')
  })
})

describe('fitLegalSize', () => {
  it('requests a legal size directly', () => {
    const f = fitLegalSize(1600, 2560)
    expect(f.request).toEqual({ w: 1600, h: 2560 })
    expect(f.mode).toBe('exact')
    expect(f.beyondLimits).toBe(false)
  })
  it('1920x1080 requests 1920x1088 and trims 8 rows', () => {
    const f = fitLegalSize(1920, 1080)
    expect(f.request).toEqual({ w: 1920, h: 1088 })
    expect(f.mode).toBe('crop')
    expect(f.trim).toEqual({ w: 0, h: 8 })
  })
  it('scales up tiny targets to the minimum pixel count then down', () => {
    const f = fitLegalSize(256, 256)
    expect(isLegalSize(f.request.w, f.request.h)).toBe(true)
    expect(f.mode).toBe('scale')
    expect(f.request.w).toBeGreaterThanOrEqual(256)
  })
  it('fixes extreme ratios', () => {
    const f = fitLegalSize(2400, 400)
    expect(isLegalSize(f.request.w, f.request.h)).toBe(true)
    expect(f.request.w).toBeGreaterThanOrEqual(2400)
    expect(f.request.h).toBeGreaterThanOrEqual(400)
  })
  it('flags targets beyond the limits and returns a legal base', () => {
    const f = fitLegalSize(6000, 4000)
    expect(f.beyondLimits).toBe(true)
    expect(isLegalSize(f.request.w, f.request.h)).toBe(true)
    expect(f.target).toEqual({ w: 6000, h: 4000 })
  })
  it('always returns a legal request for a sweep of sizes', () => {
    for (const w of [64, 100, 333, 700, 1000, 1366, 1921, 2500, 3840, 5000, 9000])
      for (const h of [64, 100, 333, 700, 1080, 1500, 2160, 4000, 9000]) {
        const f = fitLegalSize(w, h)
        expect(isLegalSize(f.request.w, f.request.h), `${w}x${h} -> ${f.request.w}x${f.request.h}`).toBe(true)
        if (!f.beyondLimits) {
          expect(f.request.w).toBeGreaterThanOrEqual(w)
          expect(f.request.h).toBeGreaterThanOrEqual(h)
        }
      }
  })
  it('converts inches and DPI', () => expect(inchesToPixels(8.5, 300)).toBe(2550))
})
