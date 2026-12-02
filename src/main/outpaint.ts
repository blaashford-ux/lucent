import sharp, { type Sharp } from 'sharp'
import { apiMaskRgba, buildPatch, colorMatch } from '../core/composite'
import { actualCost } from '../core/cost'
import { learnFromResponse } from './learn'
import { fillNearest } from '../core/fill'
import { createMask, fillRect, type Mask } from '../core/mask'
import { planOutpaint, SIDE_WORDS, tileMasks, windowFor, type Expand, type Side } from '../core/outpaint'
import { buildRequest } from '../core/request'
import type { GenerationRecord, GenParams, Usage } from '../core/types'
import type { ProviderRequest } from '../providers/types'
import { renderDocument } from './exporter'
import { loadRefs, refWarnings } from './refs'
import { appendLedger } from './ledger'
import type { PipelineCtx } from './pipeline'
import { getProvider } from './providers'
import { getConfig } from './state'

export interface OutpaintRequest {
  width: number
  height: number
  params: GenParams
  keeps: string[]
  expand: Expand
  /** Largest block of new pixels per pass. */
  tileFill?: number
  overlap?: number
  colorMatch: boolean
  styleLock: boolean
  /** What each new edge should show, for example { top: 'more red sky', bottom: 'her legs and the ground' }. */
  sidePrompts?: Partial<Record<Side, string>>
}

/** Straight-alpha source-over of one pixel of `src` onto `dst`. */
function over(dst: Uint8Array, di: number, src: Uint8Array, si: number) {
  const a1 = src[si + 3]
  if (a1 === 0) return
  const a0 = dst[di + 3]
  if (a1 === 255 || a0 === 0) {
    dst[di] = src[si]; dst[di + 1] = src[si + 1]; dst[di + 2] = src[si + 2]; dst[di + 3] = a1 === 255 ? 255 : Math.max(a0, a1)
    return
  }
  const t1 = a1 / 255, t0 = (a0 / 255) * (1 - t1)
  const out = t1 + t0
  for (let c = 0; c < 3; c++) dst[di + c] = Math.round((src[si + c] * t1 + dst[di + c] * t0) / out)
  dst[di + 3] = Math.round(out * 255)
}

const rgba = async (img: Sharp) => {
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data), w: info.width, h: info.height }
}

/**
 * Outpaint: place the original on a larger canvas, then fill the new area one side at a time in overlapping tiles.
 * Every pass is saved as soon as it arrives, so a failure or cancel never loses what was already paid for.
 */
export async function runOutpaint(g: GenerationRecord, ctx: PipelineCtx): Promise<GenerationRecord> {
  const req = g.request as unknown as OutpaintRequest
  const project = ctx.project
  const doc = project.getDoc(g.documentId!)
  const { expand } = req
  const overlap = req.overlap ?? 96
  const W = expand.w, H = expand.h
  if (W < doc.width || H < doc.height) throw Object.assign(new Error('The target must be at least as large as the image. To shrink the canvas use Image > Canvas size.'), { code: 'invalid_request' })

  const plan = planOutpaint(doc.width, doc.height, expand, { maxFill: req.tileFill })
  if (!plan.tiles.length) throw Object.assign(new Error('The target is the same size as the image, so there is nothing to fill.'), { code: 'invalid_request' })
  const { x: ox, y: oy } = plan.original

  const flat = await renderDocument(project, doc)
  const orig = await rgba(sharp(flat))
  const style = doc.styleLocked ? doc.style : g.fields.style
  // No whole-picture style reference here: it shows the model the subjects again, and it then copies them into the new area.
  // Each pass already sees a wide window of the real picture, which carries the style. The locked style text is still sent.
  const referenceLines = ['Image 1: base canvas. Fill the masked area as a seamless continuation of the visible image.']
  const extra = await loadRefs(project, req as never, 1)
  referenceLines.push(...extra.lines)
  const sidePrompts = req.sidePrompts ?? {}
  const promptFor = (side?: Side) =>
    buildRequest({
      fields: g.fields, keeps: req.keeps, style, isEdit: true, continuation: true, params: req.params, width: W, height: H, referenceLines,
      side: side ? { where: SIDE_WORDS[side], text: sidePrompts[side] ?? '' } : undefined
    }).prompt
  const built = { prompt: promptFor() }
  g.prompt = built.prompt

  const variants = Math.max(1, req.params.n)
  const total = plan.tiles.length * variants
  g.request = {
    ...g.request,
    plan: { tiles: plan.tiles.length, sides: plan.sides, original: plan.original },
    expandResult: { w: W, h: H, ox, oy },
    placement: { x: 0, y: 0, w: W, h: H },
    progress: { done: 0, total },
    tilePrompts: plan.tiles.map((t) => promptFor(t.side)),
    warnings: refWarnings(extra),
    sent: { ...req.params, n: 1, prompt: built.prompt, passes: total, images: 1 + extra.images.length }
  }
  g.rawFiles = []
  ctx.save(g)

  const files: string[] = []
  const usageTotal: Usage = { inputTokens: 0, outputTokens: 0, partialImages: 0 }
  let done = 0
  for (let v = 0; v < variants; v++) {
    const canvas = new Uint8Array(W * H * 4) // transparent: unknown
    const patch = new Uint8Array(W * H * 4)
    const known: Mask = createMask(W, H)
    for (let y = 0; y < orig.h; y++) canvas.set(orig.data.subarray(y * orig.w * 4, (y + 1) * orig.w * 4), ((oy + y) * W + ox) * 4)
    fillRect(known, plan.original)

    for (let k = 0; k < plan.tiles.length; k++) {
      const tile = plan.tiles[k]
      const win = windowFor(tile.fill, W, H, overlap)
      const wr = win.rect
      const masks = tileMasks(wr, tile.fill, known, overlap)

      // image 1: the canvas window (unknown area transparent), fitted to a legal API size
      const winPx = Buffer.alloc(wr.w * wr.h * 4)
      for (let y = 0; y < wr.h; y++) winPx.set(canvas.subarray(((wr.y + y) * W + wr.x) * 4, ((wr.y + y) * W + wr.x + wr.w) * 4), y * wr.w * 4)
      // Resampling transparent pixels smears them into the colours, so fill the unknown area from its neighbours first,
      // resize the colours, and carry "unknown" as a separate crisp alpha channel.
      const filled = fillNearest(new Uint8Array(winPx), wr.w, wr.h)
      const rgbSized = await sharp(Buffer.from(filled.data), { raw: { width: wr.w, height: wr.h, channels: 4 } }).removeAlpha().resize(win.fit.request.w, win.fit.request.h, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
      const knownAlpha = Buffer.from(filled.unknown.map((u) => 255 - u))
      const alphaSized = await sharp(knownAlpha, { raw: { width: wr.w, height: wr.h, channels: 1 } }).resize(win.fit.request.w, win.fit.request.h, { fit: 'fill', kernel: 'nearest' }).extractChannel(0).raw().toBuffer()
      const image1 = await sharp(rgbSized, { raw: { width: win.fit.request.w, height: win.fit.request.h, channels: 3 } }).joinChannel(alphaSized, { raw: { width: win.fit.request.w, height: win.fit.request.h, channels: 1 } }).png().toBuffer()
      // mask: transparent where the model should regenerate
      const regen = await sharp(Buffer.from(masks.regenerate.data), { raw: { width: wr.w, height: wr.h, channels: 1 } }).resize(win.fit.request.w, win.fit.request.h, { fit: 'fill' }).extractChannel(0).raw().toBuffer()
      if (regen.length !== win.fit.request.w * win.fit.request.h || alphaSized.length !== win.fit.request.w * win.fit.request.h) throw new Error('Internal error: mask size mismatch.')
      const maskPng = await sharp(Buffer.from(apiMaskRgba({ w: win.fit.request.w, h: win.fit.request.h, data: new Uint8Array(regen) })), { raw: { width: win.fit.request.w, height: win.fit.request.h, channels: 4 } }).png().toBuffer()

      if (v === 0 && k === 0) {
        g.rawFiles.push(await project.saveFile('raw', `${g.id}-input.png`, image1), await project.saveFile('raw', `${g.id}-mask.png`, maskPng))
        ctx.save(g)
      }
      const pr: ProviderRequest = {
        ...req.params, kind: 'edit', n: 1, partialImages: 0, prompt: promptFor(tile.side), size: win.fit.request,
        images: [image1, ...extra.images], mask: maskPng
      }
      const result = await getProvider().edit(pr, { signal: ctx.signal, onPartial: ctx.onPartial })
      g.rawFiles.push(await project.saveFile('raw', `${g.id}-v${v + 1}-t${k + 1}.png`, result.images[0]))
      usageTotal.inputTokens += result.usage.inputTokens
      usageTotal.outputTokens += result.usage.outputTokens
      if (result.usage.textInputTokens !== undefined) usageTotal.textInputTokens = (usageTotal.textInputTokens ?? 0) + result.usage.textInputTokens
      if (result.usage.imageInputTokens !== undefined) usageTotal.imageInputTokens = (usageTotal.imageInputTokens ?? 0) + result.usage.imageInputTokens
      const tileCost = actualCost(getConfig(), pr.model, result.usage)
      learnFromResponse(pr, result.usage)
      g.costUsd += tileCost
      g.usage = { ...usageTotal }
      done++
      g.request = { ...g.request, progress: { done, total } }
      ctx.save(g)
      await appendLedger({ ts: Date.now(), project: project.info.name, kind: 'generation', ref: `${g.id}#${done}`, costUsd: tileCost, note: `${tile.side} pass ${k + 1} of ${plan.tiles.length}` }).catch(() => undefined)

      // composite this pass: the fill area fully, the overlap band feathered, nothing else
      const res = await rgba(sharp(result.images[0]).resize(wr.w, wr.h, { fit: 'fill', kernel: 'lanczos3' }))
      let pixels: Uint8Array = res.data
      if (req.colorMatch) pixels = colorMatch(new Uint8Array(winPx), pixels, masks.alpha).data
      const tilePatch = buildPatch(pixels, masks.alpha)
      for (let y = 0; y < wr.h; y++) {
        for (let x = 0; x < wr.w; x++) {
          const si = (y * wr.w + x) * 4
          if (tilePatch[si + 3] === 0) continue
          const di = ((wr.y + y) * W + wr.x + x) * 4
          over(canvas, di, tilePatch, si)
          over(patch, di, tilePatch, si)
        }
      }
      fillRect(known, tile.fill)
    }
    const png = await sharp(Buffer.from(patch), { raw: { width: W, height: H, channels: 4 } }).png().toBuffer()
    files.push(await project.saveFile('images', `${g.id}-${v + 1}.png`, png))
    g.files = [...files]
    ctx.save(g)
  }
  return g
}
