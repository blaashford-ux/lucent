import sharp from 'sharp'
import type { CapabilityResult } from '../core/ipc'
import { actualCost } from '../core/cost'
import type { ProviderRequest } from '../providers/types'
import { getProvider, providerKind } from './providers'
import { getConfig, setConfig } from './state'
import { appendLedger, readLedger } from './ledger'

export const CAPABILITY_BUDGET_USD = 5

const BASE: ProviderRequest = {
  kind: 'generate', model: '', prompt: 'A simple red circle on a plain background.', size: { w: 1024, h: 640 }, quality: 'low',
  complexity: 'low', background: 'auto', outputFormat: 'png', compression: 100, n: 1, moderation: 'auto', partialImages: 0
}

const blank = (alpha: number) =>
  sharp({ create: { width: 1024, height: 640, channels: 4, background: { r: 128, g: 128, b: 128, alpha } } }).png().toBuffer()

/** Probes of the capability table with real calls. The mock provider never counts as verified. */
export async function runCapabilityChecks(models: string[], items: string[]): Promise<CapabilityResult[]> {
  const out: CapabilityResult[] = []
  if (providerKind() === 'mock') {
    return models.flatMap((model) =>
      items.map((item) => ({ model, item, status: 'not verified' as const, note: 'The mock provider cannot verify the real API.', costUsd: 0 }))
    )
  }
  const spent = (await readLedger()).filter((e) => e.kind === 'capability-check').reduce((a, e) => a + e.costUsd, 0)
  let budgetLeft = CAPABILITY_BUDGET_USD - spent
  const provider = getProvider()
  const cfg = getConfig()
  for (const model of models) {
    for (const item of items) {
      if (budgetLeft <= 0.25) {
        out.push({ model, item, status: 'not verified', note: `Skipped: the US$${CAPABILITY_BUDGET_USD} capability-check budget is used up.`, costUsd: 0 })
        continue
      }
      const req: ProviderRequest = { ...BASE, model }
      try {
        if (item === 'transparency') req.background = 'transparent'
        else if (item === 'xhigh' || item === 'max') req.quality = item
        else if (item === 'gif' || item === 'svg') req.outputFormat = item
        const signal = new AbortController().signal
        const res =
          item === 'markup'
            ? await provider.edit({ ...req, kind: 'edit', images: [await blank(255)], markup: await blank(0) }, { signal })
            : await provider.generate(req, { signal })
        let note = 'Accepted.'
        let ok = true
        if (item === 'transparency') {
          const st = await sharp(res.images[0]).stats()
          ok = !st.isOpaque
          note = ok ? 'Returned an image with transparent pixels.' : 'Accepted, but the image has no transparency.'
        }
        const cost = actualCost(cfg, model, res.usage)
        budgetLeft -= cost
        await appendLedger({ ts: Date.now(), project: '(capability checks)', kind: 'capability-check', ref: `${model}:${item}`, costUsd: cost })
        out.push({ model, item, status: ok ? 'verified' : 'failed', note, costUsd: cost })
      } catch (e) {
        out.push({ model, item, status: 'failed', note: (e as Error).message, costUsd: 0 })
      }
    }
  }
  const updated = cfg.models.map((m) => ({ ...m, verified: { ...m.verified } }))
  for (const r of out) {
    const m = updated.find((x) => x.id === r.model)
    if (m && r.status !== 'not verified') m.verified[r.item] = r.status === 'verified'
  }
  setConfig({ models: updated })
  return out
}
