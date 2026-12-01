import { trimReferences } from '../core/library'
import type { Project } from './project'

export interface RefRequest {
  refs?: string[]
  styleRefs?: string[]
}

export interface LoadedRefs {
  images: Buffer[]
  /** Numbered role lines for the prompt, e.g. "Image 3: reference. Keep these details." */
  lines: string[]
  dropped: string[]
  missing: string[]
}

/**
 * Load the user's reference images after the images already in the request (`used` of them), under the 16-image limit.
 * Style references go before other references; what does not fit is dropped last-first and reported.
 */
export async function loadRefs(project: Project, req: RefRequest, used: number, max = 16): Promise<LoadedRefs> {
  const items: { key: string; priority: number; kind: 'style' | 'ref' }[] = []
  ;(req.styleRefs ?? []).forEach((r, i) => items.push({ key: r, priority: 10 + i, kind: 'style' }))
  ;(req.refs ?? []).forEach((r, i) => items.push({ key: r, priority: 100 + i, kind: 'ref' }))
  const { kept, dropped } = trimReferences(items, Math.max(0, max - used))
  const images: Buffer[] = []
  const lines: string[] = []
  const missing: string[] = []
  for (const key of kept) {
    const kind = items.find((i) => i.key === key)!.kind
    try {
      images.push(await project.readFile(key.replace(/^p:/, '')))
      lines.push(kind === 'style' ? `Image ${used + images.length}: style reference. Match rendering, not content.` : `Image ${used + images.length}: reference. Keep these details.`)
    } catch {
      missing.push(key.split('/').pop() ?? key)
    }
  }
  return { images, lines, dropped: dropped.map((d) => d.split('/').pop() ?? d), missing }
}

export function refWarnings(r: LoadedRefs): string[] {
  const w: string[] = []
  if (r.dropped.length) w.push(`Over the 16-image limit, so ${r.dropped.length} reference${r.dropped.length === 1 ? ' was' : 's were'} left out: ${r.dropped.join(', ')}.`)
  if (r.missing.length) w.push(`Reference image${r.missing.length === 1 ? '' : 's'} not found and skipped: ${r.missing.join(', ')}.`)
  return w
}
