import { MockProvider } from '../providers/mock'
import { OpenAIProvider } from '../providers/openai'
import type { ImageProvider } from '../providers/types'
import { keyStore } from './secrets'
import { getConfig } from './state'

let mock: MockProvider | null = null
let openai: OpenAIProvider | null = null

/** Which provider is active: tests force the mock with LUCENT_PROVIDER=mock; otherwise the Settings choice. */
export function providerKind(): 'openai' | 'mock' {
  if (process.env.LUCENT_PROVIDER === 'mock') return 'mock'
  if (process.env.LUCENT_PROVIDER === 'openai') return 'openai'
  return getConfig().provider
}

export function getProvider(): ImageProvider {
  if (providerKind() === 'mock') {
    if (!mock) {
      const delay = process.env.LUCENT_MOCK_DELAY ? Number(process.env.LUCENT_MOCK_DELAY) : undefined
      mock = new MockProvider({ delayMs: delay })
    }
    return mock
  }
  if (!openai) {
    openai = new OpenAIProvider({
      getKey: () => keyStore().peek(),
      baseUrl: process.env.LUCENT_OPENAI_BASE_URL, // tests point this at a local stub; unset in real use
      timeoutMs: process.env.LUCENT_OPENAI_TIMEOUT ? Number(process.env.LUCENT_OPENAI_TIMEOUT) : undefined
    })
  }
  return openai
}

export const providerName = () => getProvider().id
