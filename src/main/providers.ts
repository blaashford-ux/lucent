import { MockProvider } from '../providers/mock'
import type { ImageProvider } from '../providers/types'
import { ProviderError } from '../providers/types'

let mock: MockProvider | null = null

/** Returns the active provider. Tests set LUCENT_PROVIDER=mock; the OpenAI provider arrives in M1. */
export function getProvider(): ImageProvider {
  if (!mock) {
    const delay = process.env.LUCENT_MOCK_DELAY ? Number(process.env.LUCENT_MOCK_DELAY) : undefined
    mock = new MockProvider({ delayMs: delay })
  }
  return mock
}

export function providerName(): string {
  return getProvider().id
}

export { ProviderError }
