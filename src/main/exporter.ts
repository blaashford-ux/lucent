import sharp, { type OverlayOptions } from 'sharp'
import { join } from 'node:path'
import type { DocumentData, Layer } from '../core/types'
import type { ExportRequest } from '../core/ipc'
import { ensureDir, safeName, writeFileAtomic } from './fsutil'
import type { Project } from './project'

/** Flatten visible layers, in order, onto a transparent canvas the size of the document. */
export async function renderDocument(project: Project, doc: DocumentData): Promise<Buffer> {
  return renderLayers(project, doc.layers, { x: 0, y: 0, w: doc.width, h: doc.height })
}

/** Composite the visible layers in the list onto a transparent canvas covering `area` (document coordinates). */
export async function renderLayers(project: Project, layers: Layer[], area: { x: number; y: number; w: number; h: number }): Promise<Buffer> {
  const parts: OverlayOptions[] = []
  for (const l of layers) {
    if (!l.visible) continue
    let img = sharp(project.abs(l.file)).ensureAlpha()
    const meta = await img.metadata()
    if (meta.width !== l.width || meta.height !== l.height) img = img.resize(l.width, l.height, { fit: 'fill' })
    const buf = await img.raw().toBuffer({ resolveWithObject: true })
    if (l.opacity < 1) {
      const d = buf.data
      for (let i = 3; i < d.length; i += 4) d[i] = Math.round(d[i] * l.opacity)
    }
    const png = await sharp(buf.data, { raw: { width: buf.info.width, height: buf.info.height, channels: 4 } }).png().toBuffer()
    // Clip to the area: overlays must lie inside the canvas.
    const left = Math.round(l.x) - area.x, top = Math.round(l.y) - area.y
    const cx = Math.max(0, -left), cy = Math.max(0, -top)
    const cw = Math.min(buf.info.width - cx, area.w - Math.max(0, left)), ch = Math.min(buf.info.height - cy, area.h - Math.max(0, top))
    if (cw <= 0 || ch <= 0) continue
    const clipped = cx || cy || cw !== buf.info.width || ch !== buf.info.height ? await sharp(png).extract({ left: cx, top: cy, width: cw, height: ch }).png().toBuffer() : png
    parts.push({ input: clipped, left: Math.max(0, left), top: Math.max(0, top) })
  }
  const base = sharp({ create: { width: area.w, height: area.h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  return base.composite(parts).png().toBuffer()
}

export async function exportDocument(project: Project, doc: DocumentData, r: ExportRequest): Promise<string> {
  let img = sharp(await renderDocument(project, doc))
  if (r.width !== doc.width || r.height !== doc.height) img = img.resize(r.width, r.height, { fit: 'fill', kernel: 'lanczos3' })
  if (r.format === 'jpeg' || !r.keepTransparency) img = img.flatten({ background: r.background })
  // DPI is written to the file; it does not add detail.
  img = img.withMetadata({ density: r.dpi })
  const q = Math.min(100, Math.max(1, Math.round(r.quality)))
  const out =
    r.format === 'png' ? await img.png().toBuffer()
    : r.format === 'jpeg' ? await img.jpeg({ quality: q }).toBuffer()
    : await img.webp({ quality: q }).toBuffer()
  await ensureDir(r.folder)
  const file = join(r.folder, `${safeName(r.name)}.${r.format === 'jpeg' ? 'jpg' : r.format}`)
  await writeFileAtomic(file, out)
  return file
}
