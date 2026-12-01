import sharp from 'sharp'
import { buildRequest } from '../core/request'
import { actualCost } from '../core/cost'
import { getConfig } from './state'
import { getProvider } from './providers'
import { appendLedger } from './ledger'
import type { Project } from './project'
import type { GenerationRecord } from '../core/types'
import type { ProviderRequest } from '../providers/types'
import { runEdit, runInpaint } from './inpaint'
import { runOutpaint } from './outpaint'
import { loadRefs, refWarnings } from './refs'

export interface PipelineCtx {
  project: Project
  signal: AbortSignal
  onPartial: (png: Buffer, i: number) => void
  /** Called after each paid step, so the record is saved before anything can fail. */
  save: (g: GenerationRecord) => void
}

/** Runs one generation record end to end. Raw output is always written before processing. */
export async function runGeneration(g: GenerationRecord, ctx: PipelineCtx): Promise<GenerationRecord> {
  if (g.mode === 'inpaint' || g.mode === 'markup') return runInpaint(g, ctx)
  if (g.mode === 'edit') return runEdit(g, ctx)
  if (g.mode === 'outpaint') return runOutpaint(g, ctx)
  const req = g.request as unknown as {
    width: number
    height: number
    params: ProviderRequest
    keeps: string[]
    warnings?: string[]
  }
  const provider = getProvider()
  const doc = g.documentId ? ctx.project.getDoc(g.documentId) : null
  const style = doc?.styleLocked ? doc.style : g.fields.style
  // New image with reference images: they go to the edit endpoint as the only inputs.
  const refReq = g.request as unknown as { refs?: string[]; styleRefs?: string[] }
  const extra = g.mode === 'new' ? await loadRefs(ctx.project, refReq, 0) : { images: [], lines: [], dropped: [], missing: [] }
  const built = buildRequest({
    fields: g.fields, keeps: req.keeps, style, isEdit: g.mode !== 'new', params: req.params as never, width: req.width, height: req.height, referenceLines: extra.lines
  })
  const { fit, prompt } = built
  g.prompt = prompt
  const warnings: string[] = refWarnings(extra)
  if (fit.beyondLimits)
    warnings.push(
      `${req.width}×${req.height} is beyond the API limits. A smaller base (${fit.request.w}×${fit.request.h}) was generated and scaled up, which can look soft.`
    )
  g.request = { ...g.request, fit, warnings, sent: { ...req.params, size: fit.request, prompt, images: extra.images.length } }
  ctx.save(g)

  const useRefs = extra.images.length > 0
  const pr: ProviderRequest = { ...req.params, kind: useRefs ? 'edit' : 'generate', prompt, size: fit.request, ...(useRefs ? { images: extra.images } : {}) }
  const result = useRefs ? await provider.edit(pr, { signal: ctx.signal, onPartial: ctx.onPartial }) : await provider.generate(pr, { signal: ctx.signal, onPartial: ctx.onPartial })

  // 1. Save the raw response before any processing, so paid output is never lost.
  const rawFiles: string[] = []
  for (let i = 0; i < result.images.length; i++) {
    rawFiles.push(await ctx.project.saveFile('raw', `${g.id}-${i + 1}.${pr.outputFormat === 'jpeg' ? 'jpg' : pr.outputFormat}`, result.images[i]))
  }
  rawFiles.push(await ctx.project.saveFile('raw', `${g.id}.json`, Buffer.from(JSON.stringify(result.raw, null, 2))))
  g.rawFiles = rawFiles
  g.usage = result.usage
  g.costUsd = actualCost(getConfig(), pr.model, result.usage)
  ctx.save(g)
  await appendLedger({ ts: Date.now(), project: ctx.project.info.name, kind: 'generation', ref: g.id, costUsd: g.costUsd }).catch(() => undefined)

  // 2. Process to the exact target size.
  const files: string[] = []
  const sources: (string | null)[] = []
  const fmt = pr.outputFormat
  for (let i = 0; i < result.images.length; i++) {
    // SVG and GIF originals are kept as they came; the canvas layer is a raster of them (first frame for a GIF).
    if (fmt === 'svg' || fmt === 'gif') sources.push(await ctx.project.saveFile('images', `${g.id}-${i + 1}.${fmt}`, result.images[i]))
    else sources.push(null)
    let img = sharp(result.images[i], fmt === 'svg' ? { density: 144 } : {})
    if (fmt === 'svg') img = img.resize(fit.request.w, fit.request.h, { fit: 'fill' })
    if (fit.mode === 'crop') {
      const left = Math.floor(fit.trim.w / 2)
      const top = Math.floor(fit.trim.h / 2)
      img = img.extract({ left, top, width: fit.target.w, height: fit.target.h })
    } else if (fit.mode === 'scale') {
      img = img.resize(fit.target.w, fit.target.h, { fit: 'fill', kernel: 'lanczos3' })
    }
    files.push(await ctx.project.saveFile('images', `${g.id}-${i + 1}.png`, await img.png().toBuffer()))
  }
  g.files = files
  if (sources.some(Boolean)) g.request = { ...g.request, sources }
  return g
}
