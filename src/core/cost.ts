import type { AppConfig } from './config'
import type { Usage } from './types'

export function findModel(cfg: AppConfig, id: string) {
  return cfg.models.find((m) => m.id === id) ?? cfg.models[0]
}

export interface EstimateInput {
  model: string
  quality: string
  width: number
  height: number
  n: number
  partialImages: number
  referenceCount: number
  promptChars: number
}

/** Rough pre-send estimate in USD. Actual spend comes from the response `usage`. */
export function estimateCost(cfg: AppConfig, e: EstimateInput): number {
  const m = findModel(cfg, e.model)
  const mp = (e.width * e.height) / 1_000_000
  const outTokens =
    (m.tokensPerMP[e.quality] ?? m.tokensPerMP.auto) * mp * e.n + m.partialTokens * e.partialImages * e.n
  const inTokens = e.promptChars / 4 + e.referenceCount * 1100
  return (inTokens * m.priceInPerM + outTokens * m.priceOutPerM) / 1_000_000
}

export function actualCost(cfg: AppConfig, model: string, u: Usage): number {
  const m = findModel(cfg, model)
  const out = u.outputTokens + u.partialImages * m.partialTokens
  return (u.inputTokens * m.priceInPerM + out * m.priceOutPerM) / 1_000_000
}

export function formatUsd(v: number): string {
  return `US$${v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`
}
