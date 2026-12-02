import { describe, expect, it } from 'vitest'
import { actualCost, estimateBreakdown, findModel, learnTokensPerMP, sumBreakdowns } from '@core/cost'
import { DEFAULT_CONFIG } from '@core/config'
import { planInpaint, planInpaintFromBounds } from '@core/composite'
import { createMask, fillRect } from '@core/mask'

const base = { model: 'gpt-image-2.6-sunburst', quality: 'high', width: 1024, height: 1024, n: 1, partialImages: 0, inputImageMP: 0, promptChars: 400 }

describe('cost prediction', () => {
  it('uses the published rates: text in $5, image in $8, image out $30 per million tokens', () => {
    for (const id of ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare']) {
      const m = findModel(DEFAULT_CONFIG, id)
      expect([m.priceInPerM, m.priceImageInPerM, m.priceOutPerM]).toEqual([5, 8, 30])
    }
  })
  it('splits the estimate into output, text input and image input and adds up', () => {
    const b = estimateBreakdown(DEFAULT_CONFIG, { ...base, inputImageMP: 2 })
    expect(b.total).toBeCloseTo(b.output + b.textInput + b.imageInput, 10)
    expect(b.imageInput).toBeGreaterThan(0)
    expect(estimateBreakdown(DEFAULT_CONFIG, base).imageInput).toBe(0)
  })
  it('scales output with pixels, quality and variants; input is paid once', () => {
    const one = estimateBreakdown(DEFAULT_CONFIG, { ...base, inputImageMP: 1 })
    const three = estimateBreakdown(DEFAULT_CONFIG, { ...base, inputImageMP: 1, n: 3 })
    expect(three.output).toBeCloseTo(one.output * 3, 10)
    expect(three.imageInput).toBeCloseTo(one.imageInput, 10)
    expect(estimateBreakdown(DEFAULT_CONFIG, { ...base, width: 2048, height: 2048 }).output).toBeCloseTo(one.output * 4, 10)
  })
  it('bills image and text input at their own rates when the response splits them', () => {
    const c = actualCost(DEFAULT_CONFIG, 'gpt-image-2.6-flare', { inputTokens: 2_000_000, textInputTokens: 1_000_000, imageInputTokens: 1_000_000, outputTokens: 0, partialImages: 0 })
    expect(c).toBeCloseTo(5 + 8)
    expect(actualCost(DEFAULT_CONFIG, 'gpt-image-2.6-flare', { inputTokens: 1_000_000, outputTokens: 0, partialImages: 0 })).toBeCloseTo(5)
  })
  it('learns the output rate from real responses and uses it in the next estimate', () => {
    const m0 = findModel(DEFAULT_CONFIG, 'gpt-image-2.6-sunburst')
    const m1 = learnTokensPerMP(m0, 'high', 1024, 1024, 1, 3000)
    expect(m1.learned!.high).toBe(1)
    expect(m1.tokensPerMP.high).toBe(Math.round(3000 / ((1024 * 1024) / 1e6))) // the first sample replaces the guess
    const cfg = { ...DEFAULT_CONFIG, models: DEFAULT_CONFIG.models.map((m) => (m.id === m1.id ? m1 : m)) }
    const b = estimateBreakdown(cfg, base)
    expect(b.learned).toBe(true)
    expect(b.outputTokens).toBeCloseTo(3000, 0)
    const m2 = learnTokensPerMP(m1, 'high', 1024, 1024, 1, 4000)
    expect(m2.tokensPerMP.high).toBeGreaterThan(m1.tokensPerMP.high)
    expect(m2.tokensPerMP.high).toBeLessThan(Math.round(4000 / 1.048576))
    expect(learnTokensPerMP(m0, 'auto', 1024, 1024, 1, 3000)).toBe(m0) // auto depends on the image, so nothing is learned
    expect(learnTokensPerMP(m0, 'high', 1024, 1024, 1, 0)).toBe(m0)
  })
  it('adds up a list of requests', () => {
    const a = estimateBreakdown(DEFAULT_CONFIG, base)
    expect(sumBreakdowns([a, a]).total).toBeCloseTo(a.total * 2, 10)
  })
  it('predicts an inpaint from selection bounds exactly as planning from the mask does', () => {
    const m = createMask(2000, 1500)
    fillRect(m, { x: 300, y: 200, w: 400, h: 300 })
    const o = { padding: 0.35, featherPx: 12 }
    expect(planInpaintFromBounds({ x: 300, y: 200, w: 400, h: 300 }, 2000, 1500, o)).toEqual(planInpaint(m, 2000, 1500, o))
  })
})
