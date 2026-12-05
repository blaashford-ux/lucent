import { isLibraryMode } from '../core/types'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import sharp from 'sharp'
import type { ImageSource, ProjectImage } from '../core/ipc'
import { renderDocument } from './exporter'
import type { Project } from './project'

const thumb = async (buf: Buffer) => {
  const meta = await sharp(buf).metadata()
  const small = await sharp(buf).resize(240, 240, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
  return { width: meta.width ?? 0, height: meta.height ?? 0, thumb: `data:image/webp;base64,${small.toString('base64')}` }
}

function inProject(project: Project, rel: string): string {
  const abs = resolve(project.folder, rel)
  if (!abs.startsWith(project.folder + sep)) throw new Error('Outside the project.')
  return abs
}

/** The full picture behind a gallery entry: an image flattened as it looks now, or a file in the project. */
export async function sourcePng(project: Project, src: ImageSource): Promise<Buffer> {
  if ('documentId' in src) return renderDocument(project, project.getDoc(src.documentId))
  return sharp(await fs.readFile(inProject(project, src.rel))).png().toBuffer()
}

/**
 * Every picture in the project: images as they look now, full results from History (including ones never accepted),
 * and reference images. Inpaint and outpaint results are patches, so they appear only as part of their image.
 */
export async function projectImages(project: Project): Promise<ProjectImage[]> {
  const out: ProjectImage[] = []
  const seen = new Set<string>()
  const add = async (e: Omit<ProjectImage, 'width' | 'height' | 'thumb'>, load: () => Promise<Buffer>) => {
    try {
      const buf = await load()
      const hash = createHash('sha1').update(buf).digest('hex')
      if (e.kind === 'reference') {
        if (seen.has(hash)) return // every scene pass keeps its own copy of the same view
        seen.add(hash)
      }
      out.push({ ...e, ...(await thumb(buf)) })
    } catch { /* a missing or unreadable file is left out */ }
  }
  const names = new Map<string, string>()
  for (const d of project.listDocs()) {
    names.set(d.id, d.name)
    if (!project.getDoc(d.id).layers.length) continue
    await add({ id: `doc:${d.id}`, kind: 'image', label: d.name, source: { documentId: d.id } }, () => sourcePng(project, { documentId: d.id }))
  }
  for (const g of project.listGens(undefined, 100000)) {
    if (g.status !== 'done' || (g.mode !== 'new' && g.mode !== 'edit' && !isLibraryMode(g.mode))) continue
    for (const [i, rel] of g.files.entries()) {
      const label = `${names.get(g.documentId ?? '') ?? (isLibraryMode(g.mode) ? g.fields.subject : 'Result')}: result${g.files.length > 1 ? ` ${i + 1}` : ''}`
      await add({ id: `gen:${g.id}:${i}`, kind: 'result', label, source: { rel } }, () => fs.readFile(inProject(project, rel)))
    }
  }
  for (const f of await fs.readdir(join(project.folder, 'refs')).catch(() => [] as string[])) {
    const rel = `refs/${f}`
    await add({ id: rel, kind: 'reference', label: f.replace(/\.[^.]+$/, ''), source: { rel } }, () => fs.readFile(inProject(project, rel)))
  }
  return out
}
