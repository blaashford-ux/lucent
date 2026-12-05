import sharp from 'sharp'
import { actualCost } from '../core/cost'
import { fitLegalSize } from '../core/size'
import { paramsForPreset } from '../core/config'
import type { ProviderRequest } from '../providers/types'
import { renderDocument } from './exporter'
import { appendLedger } from './ledger'
import type { PipelineCtx } from './pipeline'
import { learnFromResponse } from './learn'
import type { GenerationRecord } from '../core/types'
import type { Library } from './library'
import { getProvider } from './providers'
import { getConfig, getState } from './state'
import { writeFileAtomic } from './fsutil'
import { bounds, type Mask } from '../core/mask'

export const libraryParams = () => ({ ...paramsForPreset('edit'), moderation: getState().moderation })

export type SheetKind = 'turnaround' | 'expressions'

export const SHEET_LAYOUT: Record<SheetKind, { w: number; h: number; cols: number; rows: number; roles: string[]; labels: string[] }> = {
  turnaround: { w: 1536, h: 512, cols: 5, rows: 1, roles: ['face', 'front', 'three_quarter', 'side', 'back'], labels: ['Face', 'Front', '3/4', 'Side', 'Back'] },
  expressions: { w: 1536, h: 1024, cols: 3, rows: 2, roles: ['expr_neutral', 'expr_happy', 'expr_angry', 'expr_sad', 'expr_surprised', 'expr_wary'], labels: ['Neutral', 'Happy', 'Angry', 'Sad', 'Surprised', 'Wary'] }
}

/** One library request, recorded like any other generation: raw response first, then the picture, then the cost. */
async function send(g: GenerationRecord, ctx: PipelineCtx, req: ProviderRequest, process: (img: Buffer) => Promise<Buffer>): Promise<Buffer> {
  g.prompt = req.prompt
  g.request = { ...g.request, width: req.size.w, height: req.size.h, sent: { ...req, images: req.images?.length ?? 0 } }
  ctx.save(g)
  const provider = getProvider()
  const o = { signal: ctx.signal, onPartial: ctx.onPartial }
  const res = req.kind === 'edit' ? await provider.edit(req, o) : await provider.generate(req, o)
  g.rawFiles = [
    await ctx.project.saveFile('raw', `${g.id}-1.png`, res.images[0]),
    await ctx.project.saveFile('raw', `${g.id}.json`, Buffer.from(JSON.stringify(res.raw, null, 2)))
  ]
  g.usage = res.usage
  g.costUsd = actualCost(getConfig(), req.model, res.usage)
  learnFromResponse(req, res.usage)
  ctx.save(g)
  await appendLedger({ ts: Date.now(), project: ctx.project.info.name, kind: 'generation', ref: g.id, costUsd: g.costUsd }).catch(() => undefined)
  const png = await process(res.images[0])
  g.files = [await ctx.project.saveFile('images', `${g.id}-1.png`, png)]
  ctx.save(g)
  return png
}

/**
 * Generate a turnaround or expression sheet for a character with the character's fixed traits, one image with all views.
 * The sheet is kept in the library; the user then crops each view out and approves it into a slot.
 */
export async function generateSheet(lib: Library, assetId: string, kind: SheetKind, g: GenerationRecord, ctx: PipelineCtx) {
  const a = lib.getAsset(assetId)
  if (!a) throw Object.assign(new Error('That character no longer exists.'), { code: 'ENOENT' })
  const L = SHEET_LAYOUT[kind]
  const layout = kind === 'turnaround'
    ? 'Character turnaround sheet. Five full views of the same character side by side in one row, on a plain neutral background: face close-up, front, three-quarter, side, back. Identical character, outfit and proportions in every view.'
    : 'Character expression sheet. Six head-and-shoulders views of the same character in a grid of three columns and two rows, on a plain neutral background: neutral, happy, angry, sad, surprised, wary. Identical character in every view.'
  const refs: Buffer[] = []
  for (const role of ['front', 'face']) {
    const img = a.images.find((i) => i.role === role)
    if (img) { refs.push(await (await import('node:fs/promises')).readFile(lib.abs(img.file))); break }
  }
  const prompt = [layout, `Character: ${a.name}. ${a.traits}`.trim(), a.neverChange.trim() ? `Do not change: ${a.neverChange.trim()}.` : '', 'No text or watermarks.'].filter(Boolean).join('\n')
  const fit = fitLegalSize(L.w, L.h)
  const params = libraryParams()
  const req: ProviderRequest = { ...params, kind: refs.length ? 'edit' : 'generate', prompt, size: fit.request, ...(refs.length ? { images: refs } : {}) }
  const png = await send(g, ctx, req, (img) => sharp(img).resize(L.w, L.h, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer())
  const rel = `files/${assetId}/sheet-${kind}-${Date.now()}.png`
  await writeFileAtomic(lib.abs(rel), png)
  return { file: rel, costUsd: g.costUsd, width: L.w, height: L.h, layout: { cols: L.cols, rows: L.rows, roles: L.roles, labels: L.labels } }
}

/** Extract a garment or item from the current image onto a transparent background, into an asset slot. */
export async function extractAsset(lib: Library, docId: string, assetId: string, role: string, kind: 'clothing' | 'equipment', hint: string, selection: Mask | null, g: GenerationRecord, ctx: PipelineCtx) {
  const project = ctx.project
  const doc = project.getDoc(docId)
  let flat = sharp(await renderDocument(project, doc))
  const b = selection ? bounds(selection) : null
  if (b) {
    const pad = Math.round(Math.max(b.w, b.h) * 0.1)
    const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad)
    flat = flat.extract({ left: x, top: y, width: Math.min(doc.width - x, b.w + 2 * pad), height: Math.min(doc.height - y, b.h + 2 * pad) })
  }
  const crop = await flat.png().toBuffer()
  const meta = await sharp(crop).metadata()
  const fit = fitLegalSize(meta.width ?? 1024, meta.height ?? 1024)
  const image1 = await sharp(crop).resize(fit.request.w, fit.request.h, { fit: 'fill' }).png().toBuffer()
  const what = kind === 'clothing' ? 'garment' : 'item'
  const prompt = `Extract the ${hint.trim() || what} from the image and show it alone, upright and fully visible, on a transparent background. Keep its cut, colours, materials and details exactly. No person, no other objects, no text.`
  const params = { ...libraryParams(), background: 'transparent' as const }
  const req: ProviderRequest = { ...params, kind: 'edit', prompt, size: fit.request, images: [image1] }
  const png = await send(g, ctx, req, async (img) => img)
  return { asset: await lib.setImage(assetId, role, png, ''), costUsd: g.costUsd }
}
