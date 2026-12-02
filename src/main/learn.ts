import { learnTokensPerMP } from '../core/cost'
import type { ProviderRequest } from '../providers/types'
import type { Usage } from '../core/types'
import { providerKind } from './providers'
import { getConfig, setConfig } from './state'

/**
 * Teach the pre-send estimate from one real response, so the cost shown before Generate follows what the account is billed.
 * The mock provider's token counts are made up, so nothing is learned from them.
 */
export function learnFromResponse(pr: Pick<ProviderRequest, 'model' | 'quality' | 'size' | 'n'>, usage: Usage) {
  if (providerKind() === 'mock') return
  const cfg = getConfig()
  const models = cfg.models.map((m) => (m.id === pr.model ? learnTokensPerMP(m, pr.quality, pr.size.w, pr.size.h, pr.n, usage.outputTokens) : m))
  setConfig({ models })
}
