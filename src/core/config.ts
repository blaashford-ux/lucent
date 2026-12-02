import type { GenParams, PresetName, Quality } from './types'

/** Editable config: model capabilities and prices. Stored in settings, overridable by the user. */

export interface ModelCaps {
  id: string
  label: string
  qualities: Quality[]
  complexity: boolean
  transparency: boolean
  markup: boolean
  maxN: number
  maxPartial: number
  /** USD per million tokens: text input, image input and image output. */
  priceInPerM: number
  priceImageInPerM?: number
  priceOutPerM: number
  /** Input image tokens per megapixel sent. An estimate (patch-based, about 1000 per MP, a little more for reference-heavy edits). */
  imageInTokensPerMP?: number
  /** How many real responses have taught tokensPerMP for each quality. */
  learned?: Record<string, number>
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

/** The image generation guide lists low to max quality for Sunburst and Flare in both 2.5 and 2.6. */
const caps = (id: string, label: string): ModelCaps => ({
  id,
  label,
  qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  complexity: true,
  transparency: true,
  markup: true,
  maxN: 10,
  maxPartial: 3,
  // developers.openai.com/api/docs/models/gpt-image-2.6-sunburst and -flare: text in $5, image in $8, image out $30 per 1M tokens.
  priceInPerM: 5,
  priceImageInPerM: 8,
  priceOutPerM: 30,
  imageInTokensPerMP: 1100,
  learned: {},
  partialTokens: 100,
  tokensPerMP: { auto: 1500, low: 400, medium: 1100, high: 2600, xhigh: 4200, max: 6000 },
  verified: { transparency: null, markup: null, xhigh: null, max: null }
})

export const DEFAULT_CONFIG: AppConfig = {
  provider: 'openai',
  // Prices are from the model pages. Output tokens per megapixel are estimates until real responses teach them.
  models: [
    caps('gpt-image-2.6-sunburst', 'Sunburst (detail, precise edits)'),
    caps('gpt-image-2.6-flare', 'Flare (speed)'),
    caps('gpt-image-2.5-sunburst', 'Sunburst 2.5'),
    caps('gpt-image-2.5-flare', 'Flare 2.5')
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
