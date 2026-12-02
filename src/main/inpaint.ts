import sharp, { type Sharp } from 'sharp'
import { apiMaskRgba, buildPatch, colorMatch, compositeAlpha, planInpaint } from '../core/composite'
import { actualCost } from '../core/cost'
import { learnFromResponse } from './learn'
import { bounds, createMask, fillRect, type Mask, type Rect } from '../core/mask'
import { buildRequest } from '../core/request'
import type { GenerationRecord, GenParams } from '../core/types'
import type { ProviderRequest } from '../providers/types'
import { renderDocument } from './exporter'
import { loadRefs, refWarnings } from './refs'
import { numberLines } from '../core/scene'
import type { SceneMeta } from '../core/ipc'
import { estimateShift } from '../core/align'
import { fitLegalSize } from '../core/size'
import { appendLedger } from './ledger'
import { getProvider } from './providers'
import type { PipelineCtx } from './pipeline'
import type { Project } from './project'
import { getConfig } from './state'
import type { DocumentData } from '../core/types'

export interface InpaintRequest {
  width: number
  height: number
  params: GenParams
  keeps: string[]
  selectionFile?: string
  markupFile?: string
  featherPx: number
  padding: number
  colorMatch: boolean
  styleLock: boolean
}

export async function readMask(project: Project, rel: string): Promise<Mask> {
  const { data, info } = await sharp(project.abs(rel)).extractChannel(0).raw().toBuffer({ resolveWithObject: true })
  return { w: info.width, h: info.height, data: new Uint8Array(data) }
}

export async function writeMask(project: Project, name: string, m: Mask): Promise<string> {
  const png = await sharp(Buffer.from(m.data), { raw: { width: m.w, height: m.h, channels: 1 } }).png().toBuffer()
  return project.saveFile('masks', name, png)
}

const rgbaOf = async (img: Sharp) => {
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data), w: info.width, h: info.height }
}

/** A reduced copy of the current image, used as the style reference when none exists yet. */
export async function ensureStyleRef(project: Project, doc: DocumentData, flat: Buffer): Promise<string> {
  if (doc.styleRef) return doc.styleRef
  const small = await sharp(flat).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#000' }).png().toBuffer()
  const rel = await project.saveFile('styles', `${doc.id}-style.png`, small)
  doc.styleRef = rel
  project.saveDoc(doc)
  return rel
}

/** Inpaint and Markup: edit only the selection, composite locally, never overwrite the source. */
export async function runInpaint(g: GenerationRecord, ctx: PipelineCtx): Promise<GenerationRecord> {
  const req = g.request as unknown as InpaintRequest
  const project = ctx.project
  const doc = project.getDoc(g.documentId!)
  const markupMode = g.mode === 'markup'

  const flat = await renderDocument(project, doc)

  // Selection (what changes) and, in markup mode, the annotation overlay.
  let selection: Mask | null = req.selectionFile ? await readMask(project, req.selectionFile) : null
  let markupFull: { data: Uint8Array; w: number; h: number } | null = null
  if (markupMode && req.markupFile) markupFull = await rgbaOf(sharp(project.abs(req.markupFile)))
  if ((!selection || !bounds(selection)) && markupFull) {
    // No selection in markup mode: the region around the marks is what may change.
    const alpha = createMask(markupFull.w, markupFull.h)
    for (let i = 0; i < alpha.data.length; i++) alpha.data[i] = markupFull.data[i * 4 + 3] > 0 ? 255 : 0
    const b = bounds(alpha)
    if (b) {
      selection = createMask(doc.width, doc.height)
      const pad = 24
      fillRect(selection, { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad })
    }
  }
  const plan = selection ? planInpaint(selection, doc.width, doc.height, { padding: req.padding, featherPx: req.featherPx }) : null
  if (!selection || !plan) throw Object.assign(new Error('Nothing is selected.'), { code: 'invalid_request' })
  const { crop, fit } = plan

  // Style lock: locked text goes in word for word, plus a reduced copy of the image as style reference.
  const style = doc.styleLocked ? doc.style : g.fields.style
  const styleRef = req.styleLock ? await ensureStyleRef(project, doc, flat) : null
  const referenceLines = ['Image 1: base canvas. ' + (markupMode ? 'Follow the markup annotations, and do not reproduce them.' : 'Edit only the masked area.')]
  if (styleRef) referenceLines.push('Image 2: style reference. Match rendering, not content.')
  const extra = await loadRefs(project, req as never, 1 + (styleRef ? 1 : 0))
  referenceLines.push(...extra.lines)
  // Scene composer pass: the character references come numbered and with their roles; the prompt ends with never-change and no-text lines.
  const scene = (g.request as unknown as { scene?: SceneMeta }).scene
  let sceneImages: Buffer[] = []
  const sceneNotes: string[] = []
  if (scene) {
    referenceLines.length = 0
    const loaded: { buf: Buffer; item: SceneMeta['refs'][number] }[] = []
    for (const item of scene.refs) {
      try { loaded.push({ buf: await project.readFile(item.key.replace(/^p:/, '')), item }) } catch { sceneNotes.push(`Reference ${item.label} was not found and was skipped.`) }
    }
    const nl = numberLines(loaded.map((l) => ({ key: l.item.key, role: l.item.role, label: l.item.label, priority: 0 })), !!styleRef)
    referenceLines.push(...nl.lines)
    sceneImages = loaded.map((l) => l.buf)
    if (scene.dropped.length) sceneNotes.push(`Over the 16-image limit, so these were left out: ${scene.dropped.join(', ')}.`)
  }
  const built = buildRequest({ fields: g.fields, keeps: req.keeps, style, isEdit: true, params: req.params, width: crop.w, height: crop.h, referenceLines, ...(scene ? { neverChange: scene.neverChange, noText: true, placeFigures: true } : {}) })
  g.prompt = built.prompt

  // Crop, fit to a legal size, build mask or markup at the same size.
  const cropped = sharp(flat).extract({ left: crop.x, top: crop.y, width: crop.w, height: crop.h })
  const image1 = await cropped.clone().resize(fit.request.w, fit.request.h, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer()
  const images: Buffer[] = [image1]
  if (styleRef) images.push(await project.readFile(styleRef))
  images.push(...(scene ? sceneImages : extra.images))

  let maskPng: Buffer | undefined
  let markupPng: Buffer | undefined
  const selCrop = new Uint8Array(crop.w * crop.h)
  for (let y = 0; y < crop.h; y++) selCrop.set(selection.data.subarray((crop.y + y) * selection.w + crop.x, (crop.y + y) * selection.w + crop.x + crop.w), y * crop.w)
  if (markupMode && markupFull) {
    const mk = Buffer.alloc(crop.w * crop.h * 4)
    for (let y = 0; y < crop.h; y++) for (let x = 0; x < crop.w; x++) {
      const s = ((crop.y + y) * markupFull.w + crop.x + x) * 4
      const d = (y * crop.w + x) * 4
      mk[d] = markupFull.data[s]; mk[d + 1] = markupFull.data[s + 1]; mk[d + 2] = markupFull.data[s + 2]; mk[d + 3] = markupFull.data[s + 3]
    }
    markupPng = await sharp(mk, { raw: { width: crop.w, height: crop.h, channels: 4 } }).resize(fit.request.w, fit.request.h, { fit: 'fill' }).png().toBuffer()
  } else {
    const sized = await sharp(Buffer.from(selCrop), { raw: { width: crop.w, height: crop.h, channels: 1 } }).resize(fit.request.w, fit.request.h, { fit: 'fill' }).extractChannel(0).raw().toBuffer()
    if (sized.length !== fit.request.w * fit.request.h) throw new Error('Internal error: mask size mismatch.')
    const rgba = apiMaskRgba({ w: fit.request.w, h: fit.request.h, data: new Uint8Array(sized) })
    maskPng = await sharp(Buffer.from(rgba), { raw: { width: fit.request.w, height: fit.request.h, channels: 4 } }).png().toBuffer()
  }

  g.request = {
    ...g.request,
    fit, crop, plan: { selection: plan.selection },
    placement: { x: crop.x, y: crop.y, w: crop.w, h: crop.h },
    warnings: [...refWarnings(extra), ...sceneNotes],
    sent: { ...req.params, size: fit.request, prompt: built.prompt, images: images.length, mask: !!maskPng, markup: !!markupPng }
  }
  // Inputs are kept next to the raw output so any edit can be reproduced.
  const inputs = [
    await project.saveFile('raw', `${g.id}-input.png`, image1),
    ...(maskPng ? [await project.saveFile('raw', `${g.id}-mask.png`, maskPng)] : []),
    ...(markupPng ? [await project.saveFile('raw', `${g.id}-markup.png`, markupPng)] : [])
  ]
  g.rawFiles = inputs
  ctx.save(g)

  const pr: ProviderRequest = { ...req.params, kind: 'edit', prompt: built.prompt, size: fit.request, images, mask: maskPng, markup: markupPng }
  const result = await getProvider().edit(pr, { signal: ctx.signal, onPartial: ctx.onPartial })

  // Raw response first, so paid output is never lost.
  const raw: string[] = [...inputs]
  for (let i = 0; i < result.images.length; i++) raw.push(await project.saveFile('raw', `${g.id}-${i + 1}.${pr.outputFormat === 'jpeg' ? 'jpg' : pr.outputFormat}`, result.images[i]))
  raw.push(await project.saveFile('raw', `${g.id}.json`, Buffer.from(JSON.stringify(result.raw, null, 2))))
  g.rawFiles = raw
  g.usage = result.usage
  g.costUsd = actualCost(getConfig(), pr.model, result.usage)
  learnFromResponse(pr, result.usage)
  ctx.save(g)
  await appendLedger({ ts: Date.now(), project: project.info.name, kind: 'generation', ref: g.id, costUsd: g.costUsd }).catch(() => undefined)

  // Composite locally through the feathered selection: pixels outside it are never touched.
  const alpha = compositeAlpha(selection, crop, req.featherPx)
  const origCrop = await rgbaOf(cropped.clone())
  const files: string[] = []
  const notes: string[] = []
  for (let i = 0; i < result.images.length; i++) {
    const res = await rgbaOf(sharp(result.images[i]).resize(crop.w, crop.h, { fit: 'fill', kernel: 'lanczos3' }))
    let pixels: Uint8Array = res.data
    if (req.colorMatch) {
      const cm = colorMatch(origCrop.data, pixels, alpha)
      pixels = cm.data
      if (cm.applied) notes.push(`colour-matched (shift ${cm.shift.map((v) => v.toFixed(1)).join(', ')})`)
    }
    const patch = buildPatch(pixels, alpha)
    const png = await sharp(Buffer.from(patch), { raw: { width: crop.w, height: crop.h, channels: 4 } }).png().toBuffer()
    files.push(await project.saveFile('images', `${g.id}-${i + 1}.png`, png))
  }
  g.request = { ...g.request, notes }
  g.files = files
  return g
}

export type { Rect }


/**
 * Prompt to edit: no mask. The whole image goes in, the described change comes back as a new full-size layer.
 * The result is aligned to the original, because models sometimes shift the picture a few pixels.
 */
export async function runEdit(g: GenerationRecord, ctx: PipelineCtx): Promise<GenerationRecord> {
  const req = g.request as unknown as InpaintRequest
  const project = ctx.project
  const doc = project.getDoc(g.documentId!)
  const flat = await renderDocument(project, doc)
  const fit = fitLegalSize(doc.width, doc.height)
  const style = doc.styleLocked ? doc.style : g.fields.style
  const styleRef = req.styleLock ? await ensureStyleRef(project, doc, flat) : null
  const referenceLines = ['Image 1: base canvas. Apply the described change and keep everything else as it is.']
  if (styleRef) referenceLines.push('Image 2: style reference. Match rendering, not content.')
  const extra = await loadRefs(project, req as never, 1 + (styleRef ? 1 : 0))
  referenceLines.push(...extra.lines)
  const built = buildRequest({ fields: g.fields, keeps: req.keeps, style, isEdit: true, params: req.params, width: doc.width, height: doc.height, referenceLines })
  g.prompt = built.prompt
  const image1 = await sharp(flat).resize(fit.request.w, fit.request.h, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer()
  const images: Buffer[] = [image1]
  if (styleRef) images.push(await project.readFile(styleRef))
  images.push(...extra.images)
  g.request = { ...g.request, fit, warnings: refWarnings(extra), sent: { ...req.params, size: fit.request, prompt: built.prompt, images: images.length, mask: false, markup: false } }
  g.rawFiles = [await project.saveFile('raw', `${g.id}-input.png`, image1)]
  ctx.save(g)

  const pr: ProviderRequest = { ...req.params, kind: 'edit', prompt: built.prompt, size: fit.request, images }
  const result = await getProvider().edit(pr, { signal: ctx.signal, onPartial: ctx.onPartial })
  const raw: string[] = [...g.rawFiles]
  for (let i = 0; i < result.images.length; i++) raw.push(await project.saveFile('raw', `${g.id}-${i + 1}.${pr.outputFormat === 'jpeg' ? 'jpg' : pr.outputFormat}`, result.images[i]))
  raw.push(await project.saveFile('raw', `${g.id}.json`, Buffer.from(JSON.stringify(result.raw, null, 2))))
  g.rawFiles = raw
  g.usage = result.usage
  g.costUsd = actualCost(getConfig(), pr.model, result.usage)
  learnFromResponse(pr, result.usage)
  ctx.save(g)
  await appendLedger({ ts: Date.now(), project: project.info.name, kind: 'generation', ref: g.id, costUsd: g.costUsd }).catch(() => undefined)

  // Align on a reduced copy, then crop the shifted result to the canvas.
  const small = Math.min(1, 960 / Math.max(doc.width, doc.height))
  const origSmall = await rgbaOf(sharp(flat).resize(Math.max(8, Math.round(doc.width * small)), Math.max(8, Math.round(doc.height * small))))
  const files: string[] = []
  const alignments: { dx: number; dy: number }[] = []
  let place = { x: 0, y: 0 }
  for (let i = 0; i < result.images.length; i++) {
    const full = sharp(result.images[i]).resize(doc.width, doc.height, { fit: 'fill', kernel: 'lanczos3' })
    const resSmall = await rgbaOf(sharp(result.images[i]).resize(origSmall.w, origSmall.h, { fit: 'fill' }))
    const sh = estimateShift({ rgba: origSmall.data, w: origSmall.w, h: origSmall.h }, { rgba: resSmall.data, w: resSmall.w, h: resSmall.h }, 24)
    const dx = Math.round(sh.dx / small), dy = Math.round(sh.dy / small)
    alignments.push({ dx, dy })
    let img = full
    if (dx || dy) {
      // result(x + dx, y + dy) matches original(x, y): draw the result at (-dx, -dy) and keep the part inside the canvas
      const left = Math.max(0, dx), top = Math.max(0, dy)
      img = sharp(await full.png().toBuffer()).extract({ left, top, width: doc.width - Math.abs(dx), height: doc.height - Math.abs(dy) })
      place = { x: Math.max(0, -dx), y: Math.max(0, -dy) }
    }
    files.push(await project.saveFile('images', `${g.id}-${i + 1}.png`, await img.png().toBuffer()))
  }
  g.request = { ...g.request, alignments, placement: { x: place.x, y: place.y, w: doc.width, h: doc.height } }
  g.files = files
  return g
}
