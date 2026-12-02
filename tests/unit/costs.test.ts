import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '@core/config'
import { actualCost, costParts } from '@core/cost'
import { buildProjectCosts } from '@core/costs'
import type { GenerationRecord } from '@core/types'

const model = DEFAULT_CONFIG.models[0].id
const gen = (id: string, createdAt: number, over: Partial<GenerationRecord> = {}): GenerationRecord => ({
  id, documentId: 'd1', parentId: null, mode: 'edit', status: 'done', prompt: '', fields: { style: '', subject: `step ${id}`, background: '' },
  request: { params: { model, quality: 'medium' }, sent: { size: { w: 1024, h: 1024 } } }, files: [], rawFiles: [],
  usage: { inputTokens: 1000, outputTokens: 2000, partialImages: 0, textInputTokens: 400, imageInputTokens: 600 }, costUsd: 0.1, error: null,
  accepted: true, discarded: false, favourite: false, createdAt, finishedAt: createdAt, ...over
})

describe('costParts', () => {
  it('splits output, text input and image input, and adds up to the billed total', () => {
    const u = { inputTokens: 1000, outputTokens: 2000, partialImages: 0, textInputTokens: 400, imageInputTokens: 600 }
    const p = costParts(DEFAULT_CONFIG, model, u)
    expect(p.total).toBeCloseTo(p.output + p.textInput + p.imageInput, 10)
    expect(p.total).toBeCloseTo(actualCost(DEFAULT_CONFIG, model, u), 10)
    expect(p.output).toBeGreaterThan(0)
  })
  it('counts all input as text when the response gives no split', () => {
    const p = costParts(DEFAULT_CONFIG, model, { inputTokens: 1000, outputTokens: 0, partialImages: 0 })
    expect(p.imageInput).toBe(0)
    expect(p.textInput).toBeGreaterThan(0)
  })
})

describe('buildProjectCosts', () => {
  it('lists steps oldest first with a running total', () => {
    const c = buildProjectCosts(DEFAULT_CONFIG, [gen('b', 20, { costUsd: 0.2 }), gen('a', 10, { costUsd: 0.1 })], { d1: 'Warrior' }, [])
    expect(c.items.map((i) => i.id)).toEqual(['a', 'b'])
    expect(c.items.map((i) => Math.round(i.running * 100) / 100)).toEqual([0.1, 0.3])
    expect(c.items[0].imageName).toBe('Warrior')
    expect(c.items[0].size).toBe('1024×1024')
    expect(c.total).toBeCloseTo(0.3, 10)
    expect(c.byMode.edit).toBeCloseTo(0.3, 10)
  })
  it('breaks an outpaint into its passes from the ledger', () => {
    const c = buildProjectCosts(DEFAULT_CONFIG, [gen('o', 1, { mode: 'outpaint', costUsd: 0.3 })], {}, [
      { ref: 'o#1', costUsd: 0.1, note: 'top pass 1 of 2' }, { ref: 'o#2', costUsd: 0.2, note: 'top pass 2 of 2' }
    ])
    expect(c.items[0].passes.map((p) => p.label)).toEqual(['top pass 1 of 2', 'top pass 2 of 2'])
  })
  it('keeps the cost of deleted steps in the project total, and reports unused spend', () => {
    const c = buildProjectCosts(DEFAULT_CONFIG, [gen('a', 1, { costUsd: 0.1 }), gen('b', 2, { costUsd: 0.2, discarded: true }), gen('c', 3, { costUsd: 0.05, status: 'failed' })], {}, [
      { ref: 'gone', costUsd: 0.4 }
    ])
    expect(c.deletedSpend).toBeCloseTo(0.4, 10)
    expect(c.spent).toBeCloseTo(0.75, 10)
    expect(c.unused).toBeCloseTo(0.25, 10)
  })
  it('shows library work billed to the project as a step of its own', () => {
    const c = buildProjectCosts(DEFAULT_CONFIG, [gen('a', 10)], {}, [{ ts: 20, ref: 'asset1:extract', costUsd: 0.07 }])
    expect(c.items.map((i) => i.id)).toEqual(['a', 'asset1:extract'])
    expect(c.items[1].running).toBeCloseTo(0.17, 10)
    expect(c.deletedSpend).toBe(0)
  })
})
