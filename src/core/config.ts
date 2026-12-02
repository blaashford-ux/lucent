import type { GenParams, PresetName, Quality } from './types'

/** Editable config: model capabilities and prices. Stored in settings, overridable by the user. */

export interface ModelCaps {
  id: string
  label: string
  qualities: Quality[]
  complexity: boolean
  transparency: boolean
  markup: boolean
  gifSvg: boolean
  maxN: number
  maxPartial: number
  /** USD per million tokens. */
  priceInPerM: number
  priceOutPerM: number
  /** Each partial image adds this many output tokens. */
  partialTokens: number
  /** Approximate output tokens per megapixel by quality, used for estimates only. */
  tokensPerMP: Record<string, number>
  /** Set by verified capability checks; null means not verified. */
  verified: Record<string, boolean | null>
}

export interface AppConfig {
  /** 'mock' runs fully offline and is what automated tests use. */
  provider: 'openai' | 'mock'
  models: ModelCaps[]
  spendLimitJob: number
  spendLimitDay: number
  confirmAbove: number
}

/** The API reference lists xhigh and max for the 2.5 models only. */
const caps = (id: string, label: string, priceIn: number, extraQualities = false): ModelCaps => ({
  id,
  label,
  qualities: extraQualities ? ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] : ['auto', 'low', 'medium', 'high'],
  complexity: true,
  transparency: true,
  markup: true,
  gifSvg: true,
  maxN: 10,
  maxPartial: 3,
  priceInPerM: priceIn,
  priceOutPerM: 30,
  partialTokens: 100,
  tokensPerMP: { auto: 1500, low: 400, medium: 1100, high: 2600, xhigh: 4200, max: 6000 },
  verified: { transparency: null, markup: null, xhigh: null, max: null, gif: null, svg: null }
})

export const DEFAULT_CONFIG: AppConfig = {
  provider: 'openai',
  // Input prices for 2.6 were not confirmed on an official page: editable, shown as estimates.
  models: [
    caps('gpt-image-2.6-sunburst', 'Sunburst (detail, precise edits)', 5),
    caps('gpt-image-2.6-flare', 'Flare (speed)', 5),
    caps('gpt-image-2.5-sunburst', 'Sunburst 2.5 (xhigh and max quality)', 5, true),
    caps('gpt-image-2.5-flare', 'Flare 2.5 (speed, xhigh and max quality)', 5, true)
  ],
  spendLimitJob: 1,
  spendLimitDay: 10,
  confirmAbove: 0.5
}

export const PRESETS: Record<PresetName, Pick<GenParams, 'model' | 'quality' | 'complexity'>> = {
  draft: { model: 'gpt-image-2.6-flare', quality: 'low', complexity: 'low' },
  edit: { model: 'gpt-image-2.6-sunburst', quality: 'medium', complexity: 'low' },
  final: { model: 'gpt-image-2.6-sunburst', quality: 'high', complexity: 'high' }
}

export function paramsForPreset(p: PresetName): GenParams {
  return {
    ...PRESETS[p],
    background: 'auto',
    outputFormat: 'png',
    compression: 100,
    n: 1,
    moderation: 'auto',
    partialImages: 0
  }
}
