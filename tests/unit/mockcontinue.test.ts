import { expect, it } from 'vitest'
import sharp from 'sharp'
import { MockProvider } from '@providers/mock'

it('continues an affine gradient exactly into an unknown area', async () => {
  const w = 800, h = 640
  const px = Buffer.alloc(w * h * 4)
  const f = (x: number, y: number) => [128 + 60 * ((x - 400) / w), 130 + 40 * ((y - 320) / h), 130 - 50 * ((x - 400) / w)]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4
    const unknown = y < 200
    const c = unknown ? [0, 0, 0] : f(x, y)
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = unknown ? 0 : 255
  }
  const img = await sharp(px, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()
  const mask = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 255 } } }).png().toBuffer()
  const m = new MockProvider({ delayMs: 1 })
  const r = await m.edit({ kind: 'edit', model: 'x', prompt: 'p', size: { w, h }, quality: 'low', complexity: 'low', background: 'auto', outputFormat: 'png', compression: 100, n: 1, moderation: 'auto', partialImages: 0, images: [img], mask }, { signal: new AbortController().signal })
  const out = await sharp(r.images[0]).ensureAlpha().raw().toBuffer()
  let worst = 0
  for (let y = 0; y < 200; y += 7) for (let x = 0; x < w; x += 7) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(out[(y * w + x) * 4 + c] - f(x, y)[c]))
  expect(worst).toBeLessThanOrEqual(2)
})
