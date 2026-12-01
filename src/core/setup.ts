import type { Expand } from './outpaint'
import type { GenParams, PresetName } from './types'

/**
 * A setup is a named bundle of any combination of parts. Everything here is plain data and pure functions,
 * so capturing, applying and merging are unit tested without a UI.
 */

export type PartName = 'style' | 'subject' | 'background' | 'keep' | 'cast' | 'generation' | 'size'
export const PART_ORDER: PartName[] = ['style', 'subject', 'background', 'keep', 'cast', 'generation', 'size']
export const PART_LABEL: Record<PartName, string> = {
  style: 'Style', subject: 'Subject', background: 'Background', keep: 'Keep and references', cast: 'Cast', generation: 'Generation', size: 'Size and output'
}

export interface CastMember {
  id: string
  assetId: string
  /** Version of the character asset when it was added; images used are recorded by version. */
  assetVersion: number
  name: string
  outfitId?: string
  equipmentIds: string[]
  action: string
  /** Placement area on the canvas, as fractions of the image (0 to 1). */
  area?: { x: number; y: number; w: number; h: number }
}

export interface SetupData {
  style?: { text: string; refs: string[] }
  subject?: { text: string }
  background?: { text: string; assetId?: string }
  keep?: { chips: string[]; refs: string[] }
  cast?: { members: CastMember[]; mode: 'per-character' | 'combined' }
  generation?: { preset: PresetName; params: GenParams }
  size?: { width: number; height: number; dpi: number; format: 'png' | 'jpeg' | 'webp'; transparency: boolean; expand?: Expand }
}

export interface SetupRecord {
  id: string
  name: string
  favourite: boolean
  parts: SetupData
  createdAt: number
  updatedAt: number
}

export type ApplyMode = 'replace' | 'append' | 'add'
export interface PartChoice {
  apply: boolean
  mode: ApplyMode
}
export type Choices = Partial<Record<PartName, PartChoice>>

export const hasPart = (d: SetupData, p: PartName) => d[p] !== undefined

export function partsOf(d: SetupData): PartName[] {
  return PART_ORDER.filter((p) => hasPart(d, p))
}

/** "Style, background, cast (2), generation, size" */
export function describeParts(d: SetupData): string {
  const names = partsOf(d).map((p) => {
    if (p === 'cast') return `cast (${d.cast!.members.length})`
    if (p === 'subject' || p === 'background' || p === 'style') return p === 'subject' && Object.keys(d).length === 1 ? 'Subject prompt' : p
    if (p === 'keep') return 'keep and references'
    if (p === 'size') return 'size'
    return p
  })
  if (names.length === 0) return 'Empty'
  const s = names.join(', ')
  return s[0].toUpperCase() + s.slice(1)
}

/** A setup holding only text for one part (what the Saved menus on each field store). */
export function isPromptOnly(d: SetupData): boolean {
  const p = partsOf(d)
  return p.length === 1 && (p[0] === 'style' || p[0] === 'subject' || p[0] === 'background')
}

/** One-line value of each part for lists and previews. */
export function partSummary(d: SetupData, p: PartName): string {
  switch (p) {
    case 'style': return d.style ? (d.style.text || '(no text)') + (d.style.refs.length ? ` + ${d.style.refs.length} reference image${d.style.refs.length > 1 ? 's' : ''}` : '') : ''
    case 'subject': return d.subject?.text ?? ''
    case 'background': return d.background ? [d.background.text, d.background.assetId ? 'plate from library' : ''].filter(Boolean).join(' · ') : ''
    case 'keep': return d.keep ? `${d.keep.chips.length ? d.keep.chips.join(', ') : 'no chips'}; ${d.keep.refs.length} reference image${d.keep.refs.length === 1 ? '' : 's'}` : ''
    case 'cast': return d.cast ? `${d.cast.members.map((m) => m.name).join(', ') || 'nobody'}, ${d.cast.mode === 'per-character' ? 'one pass each' : 'one combined pass'}` : ''
    case 'generation': return d.generation ? `${d.generation.preset[0].toUpperCase() + d.generation.preset.slice(1)} preset, ${modelName(d.generation.params.model)}, ${d.generation.params.quality}, ${d.generation.params.n} variant${d.generation.params.n === 1 ? '' : 's'}` : ''
    case 'size': return d.size ? `${d.size.width} × ${d.size.height}, ${d.size.dpi} DPI, ${d.size.format.toUpperCase()}${d.size.transparency ? ', transparent' : ''}` : ''
  }
}

const modelName = (m: string) => (m.includes('sunburst') ? 'Sunburst' : m.includes('flare') ? 'Flare' : m)

/** Non-empty parts of the current screen start ticked when saving (P1). */
export function nonEmptyParts(d: SetupData): PartName[] {
  return partsOf(d).filter((p) => {
    switch (p) {
      case 'style': return !!(d.style!.text.trim() || d.style!.refs.length)
      case 'subject': return !!d.subject!.text.trim()
      case 'background': return !!(d.background!.text.trim() || d.background!.assetId)
      case 'keep': return !!(d.keep!.chips.length || d.keep!.refs.length)
      case 'cast': return d.cast!.members.length > 0
      default: return true
    }
  })
}

/** Keep only the ticked parts of a snapshot. */
export function pick(d: SetupData, parts: PartName[]): SetupData {
  const out: SetupData = {}
  for (const p of parts) if (d[p] !== undefined) (out as Record<string, unknown>)[p] = structuredClone(d[p])
  return out
}

export interface ApplyContext {
  /** The image's style is locked: the style part needs a deliberate unlock first (P5). */
  styleLocked: boolean
  /** The user has unlocked the style for this apply. */
  allowStyle: boolean
  /** Library asset ids that exist. Cast members or plates that point elsewhere are reported missing (P10). */
  assetExists?: (id: string) => boolean
  /** Reference files that exist. */
  fileExists?: (rel: string) => boolean
  assetName?: (id: string) => string
}

export interface ApplyResult {
  next: SetupData
  applied: PartName[]
  skipped: { part: PartName; reason: string }[]
  /** Things the setup needs that are not here. The rest still applied (P10). */
  missing: string[]
}

const joinText = (a: string, b: string, sep = '\n') => (a.trim() && b.trim() ? `${a.replace(/\s+$/, '')}${sep}${b.trim()}` : a.trim() ? a : b)

/**
 * Apply ticked parts of a setup onto the current screen's snapshot. Replace swaps a part, append/add extends it.
 * A locked style is never replaced without `allowStyle`. Missing items are named, and everything else still applies.
 */
export function applySetup(current: SetupData, setup: SetupData, choices: Choices, ctx: ApplyContext): ApplyResult {
  const next = structuredClone(current)
  const applied: PartName[] = []
  const skipped: ApplyResult['skipped'] = []
  const missing: string[] = []

  for (const part of PART_ORDER) {
    const src = setup[part]
    const c = choices[part]
    if (src === undefined || !c?.apply) continue
    if (part === 'style' && ctx.styleLocked && !ctx.allowStyle) {
      skipped.push({ part, reason: 'The style is locked. Unlock it to apply a style; that creates a new version.' })
      continue
    }
    const append = c.mode === 'append' || c.mode === 'add'
    switch (part) {
      case 'style': {
        const s = src as NonNullable<SetupData['style']>
        const have = next.style ?? { text: '', refs: [] }
        next.style = { text: append ? joinText(have.text, s.text, ' ') : s.text, refs: append ? [...new Set([...have.refs, ...s.refs])] : [...s.refs] }
        for (const r of s.refs) if (ctx.fileExists && !ctx.fileExists(r)) missing.push(`style reference ${r.split('/').pop()}`)
        break
      }
      case 'subject':
        next.subject = { text: append ? joinText(next.subject?.text ?? '', (src as { text: string }).text) : (src as { text: string }).text }
        break
      case 'background': {
        const b = src as NonNullable<SetupData['background']>
        const have = next.background ?? { text: '' }
        next.background = { text: append ? joinText(have.text, b.text) : b.text, assetId: b.assetId ?? (append ? have.assetId : undefined) }
        if (b.assetId && ctx.assetExists && !ctx.assetExists(b.assetId)) {
          missing.push(`background plate${ctx.assetName ? ` “${ctx.assetName(b.assetId)}”` : ''}`)
          next.background.assetId = append ? have.assetId : undefined
        }
        break
      }
      case 'keep': {
        const k = src as NonNullable<SetupData['keep']>
        const have = next.keep ?? { chips: [], refs: [] }
        next.keep = { chips: append ? [...new Set([...have.chips, ...k.chips])] : [...k.chips], refs: append ? [...new Set([...have.refs, ...k.refs])] : [...k.refs] }
        for (const r of k.refs) if (ctx.fileExists && !ctx.fileExists(r)) missing.push(`reference image ${r.split('/').pop()}`)
        break
      }
      case 'cast': {
        const cs = src as NonNullable<SetupData['cast']>
        const ok: CastMember[] = []
        for (const m of cs.members) {
          if (ctx.assetExists && !ctx.assetExists(m.assetId)) { missing.push(`character ${m.name}`); continue }
          const gone = (id?: string) => !!id && !!ctx.assetExists && !ctx.assetExists(id)
          if (gone(m.outfitId)) missing.push(`outfit for ${m.name}`)
          const eq = m.equipmentIds.filter((e) => { const g = gone(e); if (g) missing.push(`equipment for ${m.name}`); return !g })
          ok.push({ ...m, id: append ? crypto.randomUUID() : m.id, outfitId: gone(m.outfitId) ? undefined : m.outfitId, equipmentIds: eq })
        }
        const have = next.cast ?? { members: [], mode: 'per-character' as const }
        next.cast = { members: append ? [...have.members, ...ok] : ok, mode: append ? have.mode : cs.mode }
        break
      }
      case 'generation':
        next.generation = structuredClone(src as NonNullable<SetupData['generation']>)
        break
      case 'size':
        next.size = structuredClone(src as NonNullable<SetupData['size']>)
        break
    }
    applied.push(part)
  }
  return { next, applied, skipped, missing: [...new Set(missing)] }
}

export interface MergedPart<K extends PartName = PartName> {
  part: K
  value: NonNullable<SetupData[K]>
  from: string
}

/** Combine several setups in order. Later setups win per part (P6); `from` says which one supplied each part. */
export function mergeSetups(list: { name: string; parts: SetupData }[]): { data: SetupData; from: Partial<Record<PartName, string>> } {
  const data: SetupData = {}
  const from: Partial<Record<PartName, string>> = {}
  for (const s of list) {
    for (const p of partsOf(s.parts)) {
      ;(data as Record<string, unknown>)[p] = structuredClone(s.parts[p])
      from[p] = s.name
    }
  }
  return { data, from }
}

export interface Change {
  part: PartName
  before: string
  after: string
  changed: boolean
}

/** What applying would change, per ticked part, for the preview (P4). */
export function previewChanges(current: SetupData, result: ApplyResult): Change[] {
  return result.applied.map((part) => {
    const before = partSummary(current, part) || '(empty)'
    const after = partSummary(result.next, part) || '(empty)'
    return { part, before, after, changed: before !== after }
  })
}
