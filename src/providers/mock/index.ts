import sharp from 'sharp'
import { ProviderError } from '../types'
import type { ImageProvider, ProviderContext, ProviderRequest, ProviderResult } from '../types'

/**
 * Deterministic offline provider used by every automated test.
 * Failure modes are triggered by markers in the prompt:
 *   [[moderation]] [[timeout]] [[ratelimit]] [[badkey]] [[offline]] [[server]] [[slow]]
 */
export interface MockOptions {
  delayMs?: number
  /** Called for every request, so tests can assert what would have been sent. */
  onRequest?: (req: ProviderRequest) => void
}

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function palette(seed: number) {
  const hue = seed % 360
  return [`hsl(${hue},45%,28%)`, `hsl(${(hue + 50) % 360},55%,42%)`, `hsl(${(hue + 140) % 360},50%,60%)`]
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ProviderError('cancelled', 'Cancelled.'))
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new ProviderError('cancelled', 'Cancelled.', { mayHaveBeenBilled: true }))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export class MockProvider implements ImageProvider {
  readonly id = 'mock'
  public requests: ProviderRequest[] = []
  constructor(private opts: MockOptions = {}) {}

  async checkKey() {
    return { ok: true, message: 'Mock provider: no key needed.' }
  }

  private fail(prompt: string) {
    if (prompt.includes('[[moderation]]'))
      throw new ProviderError('moderation_blocked', 'Blocked by moderation.', { retryable: false })
    if (prompt.includes('[[timeout]]'))
      throw new ProviderError('timeout', 'Request timed out.', { mayHaveBeenBilled: true, retryable: true })
    if (prompt.includes('[[ratelimit]]')) throw new ProviderError('rate_limit', 'Rate limited.', { retryable: true })
    if (prompt.includes('[[badkey]]')) throw new ProviderError('bad_key', 'Invalid API key.', { status: 401 })
    if (prompt.includes('[[offline]]')) throw new ProviderError('offline', 'Network unreachable.', { retryable: true })
    if (prompt.includes('[[server]]')) throw new ProviderError('server', 'Server error.', { retryable: true })
  }

  private async run(req: ProviderRequest, ctx: ProviderContext): Promise<ProviderResult> {
    const t0 = Date.now()
    this.requests.push(req)
    this.opts.onRequest?.(req)
    const delay = req.prompt.includes('[[slow]]') ? 5000 : (this.opts.delayMs ?? 40)
    await sleep(delay, ctx.signal)
    this.fail(req.prompt)
    const { w, h } = req.size
    const images: Buffer[] = []
    for (let i = 0; i < req.n; i++) {
      for (let p = 0; p < req.partialImages; p++) {
        ctx.onPartial?.(await this.render(Math.max(16, w >> 3), Math.max(16, h >> 3), req, i, 'partial'), p)
      }
      images.push(await this.render(w, h, req, i))
    }
    const usage = {
      inputTokens: Math.round(req.prompt.length / 4) + (req.images?.length ?? 0) * 1100,
      outputTokens: Math.round(((w * h) / 1_000_000) * 1000) * req.n,
      partialImages: req.partialImages * req.n
    }
    return {
      images,
      raw: { mock: true, kind: req.kind, model: req.model, size: `${w}x${h}`, n: req.n, usage },
      usage,
      elapsedMs: Date.now() - t0
    }
  }

  private async render(w: number, h: number, req: ProviderRequest, index: number, tag = ''): Promise<Buffer> {
    const seed = hash(req.prompt + index + tag)
    const [a, b, c] = palette(seed)
    const label = req.prompt.split('\n').pop()!.slice(0, 40).replace(/[<>&"]/g, '')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
<rect width="100%" height="100%" fill="${req.background === 'transparent' ? 'none' : 'url(#g)'}"/>
<circle cx="${w * 0.5}" cy="${h * 0.45}" r="${Math.min(w, h) * 0.22}" fill="${c}"/>
<text x="${w * 0.04}" y="${h * 0.95}" font-size="${Math.max(10, h * 0.04)}" fill="#fff" font-family="sans-serif">${label}</text></svg>`
    const base = sharp(Buffer.from(svg))
    if (req.kind === 'edit' && req.images?.[0]) return this.renderEdit(req, w, h, c)
    return base.png().toBuffer()
  }

  /** Edit: returns the input image with a visible change in the masked area (or everywhere with no mask). */
  private async renderEdit(req: ProviderRequest, w: number, h: number, tint: string): Promise<Buffer> {
    const base = await sharp(req.images![0]).resize(w, h, { fit: 'fill' }).ensureAlpha().png().toBuffer()
    const overlay = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${tint}" fill-opacity="0.55"/></svg>`
    )
    let tinted = await sharp(base).composite([{ input: overlay, blend: 'over' }]).png().toBuffer()
    // [[shift]] simulates a model that nudges the picture 7px right and 5px up
    if (req.prompt.includes('[[shift]]')) {
      // sharp applies extract before extend inside one pipeline, so do it in two steps
      const grown = await sharp(tinted).extend({ top: 0, bottom: 5, left: 7, right: 0, extendWith: 'mirror' }).png().toBuffer()
      tinted = await sharp(grown).extract({ left: 0, top: 5, width: w, height: h }).png().toBuffer()
    }
    if (req.mask) {
      // The mask is loose guidance: real models drift a little outside it. Simulate that.
      const m = await sharp(req.mask).resize(w, h, { fit: 'fill' }).ensureAlpha().extractChannel(3).negate().blur(Math.max(2, w / 80)).toBuffer()
      const t = await sharp(tinted).removeAlpha().toBuffer()
      tinted = await sharp(t).joinChannel(m).png().toBuffer()
      return sharp(base).composite([{ input: tinted, blend: 'over' }]).png().toBuffer()
    }
    return tinted
  }

  generate(req: ProviderRequest, ctx: ProviderContext) {
    return this.run({ ...req, kind: 'generate' }, ctx)
  }
  edit(req: ProviderRequest, ctx: ProviderContext) {
    return this.run({ ...req, kind: 'edit' }, ctx)
  }
}
