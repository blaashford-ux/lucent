import type { AppConfig, ModelCaps } from './config'
import type { Usage } from './types'

export function findModel(cfg: AppConfig, id: string) {
  return cfg.models.find((m) => m.id === id) ?? cfg.models[0]
}

export interface EstimateInput {
  model: string
  quality: string
  /** The size the API will be asked for (after fitting to legal sizes). */
  width: number
  height: number
  n: number
  partialImages: number
  /** Total megapixels of every image sent as input: the base image and reference images. 0 for a plain text-to-image request. */
  inputImageMP: number
  promptChars: number
}

export interface CostBreakdown {
  total: number
  output: number
  textInput: number
  imageInput: number
  outputTokens: number
  /** True when the output rate came from real responses rather than the built-in guess. */
  learned: boolean
}

const TEXT_OVERHEAD_TOKENS = 250 // the fixed instructions Lucent adds around the prompt

const priceImageIn = (m: ModelCaps) => m.priceImageInPerM ?? m.priceInPerM

/**
 * Pre-send estimate in USD, split by what is billed: text in, image in, image out.
 * Output tokens per megapixel are a guess until real responses have taught the app (see learnTokensPerMP); the real cost always
 * comes from the response `usage`.
 */
export function estimateBreakdown(cfg: AppConfig, e: EstimateInput): CostBreakdown {
  const m = findModel(cfg, e.model)
  const mp = (e.width * e.height) / 1_000_000
  const perMP = m.tokensPerMP[e.quality] ?? m.tokensPerMP.auto
  const outputTokens = perMP * mp * e.n + m.partialTokens * e.partialImages * e.n
  const textTokens = e.promptChars / 4 + TEXT_OVERHEAD_TOKENS
  const imageTokens = e.inputImageMP * (m.imageInTokensPerMP ?? 1100)
  const output = (outputTokens * m.priceOutPerM) / 1_000_000
  const textInput = (textTokens * m.priceInPerM) / 1_000_000
  const imageInput = (imageTokens * priceImageIn(m)) / 1_000_000
  return { total: output + textInput + imageInput, output, textInput, imageInput, outputTokens, learned: (m.learned?.[e.quality] ?? 0) > 0 }
}

export function estimateCost(cfg: AppConfig, e: EstimateInput): number {
  return estimateBreakdown(cfg, e).total
}

export function sumBreakdowns(parts: CostBreakdown[]): CostBreakdown {
  return parts.reduce(
    (a, b) => ({ total: a.total + b.total, output: a.output + b.output, textInput: a.textInput + b.textInput, imageInput: a.imageInput + b.imageInput, outputTokens: a.outputTokens + b.outputTokens, learned: a.learned && b.learned }),
    { total: 0, output: 0, textInput: 0, imageInput: 0, outputTokens: 0, learned: parts.length > 0 }
  )
}

export interface CostParts {
  output: number
  textInput: number
  imageInput: number
  total: number
}

/** What a response was billed, split by kind. When the response gives no text/image split, all input counts as text. */
export function costParts(cfg: AppConfig, model: string, u: Usage): CostParts {
  const m = findModel(cfg, model)
  const out = u.outputTokens + u.partialImages * m.partialTokens
  const split = u.textInputTokens !== undefined && u.imageInputTokens !== undefined
  const textInput = ((split ? u.textInputTokens! : u.inputTokens) * m.priceInPerM) / 1_000_000
  const imageInput = split ? (u.imageInputTokens! * priceImageIn(m)) / 1_000_000 : 0
  const output = (out * m.priceOutPerM) / 1_000_000
  return { output, textInput, imageInput, total: output + textInput + imageInput }
}

export function actualCost(cfg: AppConfig, model: string, u: Usage): number {
  return costParts(cfg, model, u).total
}

/**
 * Teach the output rate from one real response and return the updated model entry. The first sample replaces the built-in
 * guess; later ones are averaged in with more weight on the existing value, so the estimate follows what the account is billed.
 */
export function learnTokensPerMP(m: ModelCaps, quality: string, width: number, height: number, n: number, outputTokens: number): ModelCaps {
  const mp = (width * height) / 1_000_000
  if (!(mp > 0) || !(outputTokens > 0) || n < 1 || quality === 'auto') return m
  const observed = outputTokens / n / mp
  const seen = m.learned?.[quality] ?? 0
  const old = m.tokensPerMP[quality] ?? observed
  const next = seen === 0 ? observed : old * 0.6 + observed * 0.4
  return { ...m, tokensPerMP: { ...m.tokensPerMP, [quality]: Math.round(next) }, learned: { ...(m.learned ?? {}), [quality]: seen + 1 } }
}

export function formatUsd(v: number): string {
  return `US$${v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`
}
