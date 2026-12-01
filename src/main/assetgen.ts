import sharp from 'sharp'
import { actualCost } from '../core/cost'
import { fitLegalSize } from '../core/size'
import { paramsForPreset } from '../core/config'
import type { ProviderRequest } from '../providers/types'
import { renderDocument } from './exporter'
import { appendLedger } from './ledger'
import type { Library } from './library'
import { getProvider } from './providers'
import type { Project } from './project'
import { getConfig } from './state'
import { writeFileAtomic } from './fsutil'
import { bounds, type Mask } from '../core/mask'

export type SheetKind = 'turnaround' | 'expressions'

export const SHEET_LAYOUT: Record<SheetKind, { w: number; h: number; cols: number; rows: number; roles: string[]; labels: string[] }> = {
  turnaround: { w: 1536, h: 512, cols: 5, rows: 1, roles: ['face', 'front', 'three_quarter', 'side', 'back'], labels: ['Face', 'Front', '3/4', 'Side', 'Back'] },
  expressions: { w: 1536, h: 1024, cols: 3, rows: 2, roles: ['expr_neutral', 'expr_happy', 'expr_angry', 'expr_sad', 'expr_surprised', 'expr_wary'], labels: ['Neutral', 'Happy', 'Angry', 'Sad', 'Surprised', 'Wary'] }
}

/**
 * Generate a turnaround or expression sheet for a character with the character's fixed traits, one image with all views.
 * The sheet is kept in the library; the user then crops each view out and approves it into a slot.
 */
export async function generateSheet(lib: Library, assetId: string, kind: SheetKind, signal: AbortSignal) {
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
  const params = paramsForPreset('edit')
  const req: ProviderRequest = { ...params, kind: refs.length ? 'edit' : 'generate', prompt, size: fit.request, ...(refs.length ? { images: refs } : {}) }
  const provider = getProvider()
  const res = refs.length ? await provider.edit(req, { signal }) : await provider.generate(req, { signal })
  const png = await sharp(res.images[0]).resize(L.w, L.h, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer()
  const rel = `files/${assetId}/sheet-${kind}-${Date.now()}.png`
  await writeFileAtomic(lib.abs(rel), png)
  const costUsd = actualCost(getConfig(), req.model, res.usage)
  await appendLedger({ ts: Date.now(), project: '(library)', kind: 'generation', ref: `${assetId}:${kind}`, costUsd }).catch(() => undefined)
  return { file: rel, costUsd, width: L.w, height: L.h, layout: { cols: L.cols, rows: L.rows, roles: L.roles, labels: L.labels } }
}

/** Extract a garment or item from the current image onto a transparent background, into an asset slot. */
export async function extractAsset(lib: Library, project: Project, docId: string, assetId: string, role: string, kind: 'clothing' | 'equipment', hint: string, selection: Mask | null, signal: AbortSignal) {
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
  const params = { ...paramsForPreset('edit'), background: 'transparent' as const }
  const req: ProviderRequest = { ...params, kind: 'edit', prompt, size: fit.request, images: [image1] }
  const res = await getProvider().edit(req, { signal })
  const costUsd = actualCost(getConfig(), req.model, res.usage)
  await appendLedger({ ts: Date.now(), project: project.info.name, kind: 'generation', ref: `${assetId}:extract`, costUsd }).catch(() => undefined)
  return { asset: await lib.setImage(assetId, role, res.images[0], ''), costUsd }
}
