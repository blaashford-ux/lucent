import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { MockProvider } from '@providers/mock'
import { ProviderError } from '@providers/types'
import type { ProviderRequest } from '@providers/types'

const req = (over: Partial<ProviderRequest> = {}): ProviderRequest => ({
  kind: 'generate', model: 'gpt-image-2.6-flare', prompt: 'a fox', size: { w: 1024, h: 640 }, quality: 'low', complexity: 'low',
  background: 'auto', outputFormat: 'png', compression: 100, n: 1, moderation: 'auto', partialImages: 0, ...over
})
const ctx = () => ({ signal: new AbortController().signal })

describe('MockProvider', () => {
  it('returns an image of the requested size and usage', async () => {
    const r = await new MockProvider({ delayMs: 1 }).generate(req(), ctx())
    const m = await sharp(r.images[0]).metadata()
    expect([m.width, m.height]).toEqual([1024, 640])
    expect(r.usage.outputTokens).toBeGreaterThan(0)
  })
  it('is deterministic', async () => {
    const p = new MockProvider({ delayMs: 1 })
    const a = await p.generate(req(), ctx()); const b = await p.generate(req(), ctx())
    expect(a.images[0].equals(b.images[0])).toBe(true)
  })
  it.each([['[[moderation]]', 'moderation_blocked'], ['[[timeout]]', 'timeout'], ['[[ratelimit]]', 'rate_limit'], ['[[badkey]]', 'bad_key'], ['[[offline]]', 'offline']])(
    '%s -> %s', async (m, code) => {
      await expect(new MockProvider({ delayMs: 1 }).generate(req({ prompt: m }), ctx())).rejects.toMatchObject({ code })
    })
  it('aborts', async () => {
    const ac = new AbortController(); const p = new MockProvider({ delayMs: 500 })
    const run = p.generate(req(), { signal: ac.signal }); ac.abort()
    await expect(run).rejects.toBeInstanceOf(ProviderError)
  })
})
