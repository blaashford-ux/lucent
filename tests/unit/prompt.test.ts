import { describe, expect, it } from 'vitest'
import { assemblePrompt } from '@core/prompt'
import { actualCost, estimateCost } from '@core/cost'
import { DEFAULT_CONFIG } from '@core/config'

describe('assemblePrompt', () => {
  it('inserts style text word for word', () => {
    const style = '  Gritty   painterly,\tmuted "earth" tones; warm rim light.  '
    const out = assemblePrompt({ style, subject: 'a fox', background: '' })
    expect(out).toContain(`Style: ${style}`)
  })
  it('joins three fields and skips empty ones on new images', () => {
    expect(assemblePrompt({ style: '', subject: 'a fox', background: '' })).toBe('Subject: a fox')
  })
  it('uses keep-current wording for edits', () => {
    const out = assemblePrompt({ style: 's', subject: '', background: '', isEdit: true })
    expect(out).toContain('Keep the current subject.')
    expect(out).toContain('Same as current.')
  })
  it('adds keep chips and never-change list', () => {
    const out = assemblePrompt({ style: '', subject: 'x', background: 'y', keeps: ['Face', 'lighting'], neverChange: ['scar'], noText: true, isEdit: true })
    expect(out).toContain('Keep the face unchanged.')
    expect(out).toContain('Keep the lighting unchanged.')
    expect(out).toContain('Do not change: scar.')
    expect(out).toContain('No text or watermarks.')
  })
  it('ignores keep chips on a new image', () => {
    expect(assemblePrompt({ style: '', subject: 'x', background: '', keeps: ['Face'] })).toBe('Subject: x')
  })
})

describe('cost', () => {
  it('estimates scale with quality and size', () => {
    const base = { model: 'gpt-image-2.6-sunburst', width: 1024, height: 1024, n: 1, partialImages: 0, inputImageMP: 0, promptChars: 100 }
    expect(estimateCost(DEFAULT_CONFIG, { ...base, quality: 'high' })).toBeGreaterThan(estimateCost(DEFAULT_CONFIG, { ...base, quality: 'low' }))
  })
  it('computes actual cost from usage incl. partial image tokens', () => {
    const c = actualCost(DEFAULT_CONFIG, 'gpt-image-2.6-sunburst', { inputTokens: 0, outputTokens: 1_000_000, partialImages: 0 })
    expect(c).toBeCloseTo(30)
    const p = actualCost(DEFAULT_CONFIG, 'gpt-image-2.6-sunburst', { inputTokens: 0, outputTokens: 0, partialImages: 2 })
    expect(p).toBeCloseTo((200 * 30) / 1e6)
  })
})

describe('outpaint prompt', () => {
  const base = { style: '', subject: '', background: '', isEdit: true, continuation: true }
  it('always tells the model not to copy what is already visible', () => {
    expect(assemblePrompt(base)).toContain('Do not repeat, copy, duplicate or tile')
    expect(assemblePrompt({ ...base, subject: 'a dragon' })).toContain('Do not repeat, copy, duplicate or tile')
  })
  it('says where the new area is and what goes in it', () => {
    const out = assemblePrompt({ ...base, side: { where: 'above', text: 'more red sky' } })
    expect(out).toContain('The masked area is above the visible image.')
    expect(out).toContain('In this area: more red sky')
  })
  it('does not add the outpaint lines to an ordinary edit', () => {
    expect(assemblePrompt({ ...base, continuation: false, subject: 'x' })).not.toContain('Do not repeat')
  })
})
