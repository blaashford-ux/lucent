import type { Asset } from './library'
import { SLOTS, trimReferences } from './library'
import { assemblePrompt } from './prompt'
import { createMask, fillPolygon, type Mask, type Rect } from './mask'
import type { CastMember } from './setup'

/**
 * Scene composer logic. Pure functions: choose references under the 16-image limit, number them, write each role,
 * split a scene into passes, and build the assembled prompt shown to the user before anything is sent.
 */

export type PassMode = 'per-character' | 'combined'

export interface RefItem {
  /** Where the image lives: "l:files/..." in the library (copied into the project when sent) or "p:refs/..." in the project. */
  key: string
  /** Role text, without the "Image N:" prefix. */
  role: string
  /** Short label for lists and the compare view. */
  label: string
  /** Lower comes first and survives longest. */
  priority: number
  /** Cast member this reference belongs to, if any. */
  castId?: string
  assetId?: string
  assetVersion?: number
}

export interface ScenePass {
  index: number
  castIds: string[]
  /** Reference images after trimming, in order. Image numbers start after the base canvas (and style reference). */
  refs: RefItem[]
  dropped: RefItem[]
  subject: string
  background: string
  neverChange: string[]
}

export interface SceneInput {
  members: CastMember[]
  mode: PassMode
  assets: Asset[]
  /** Background text typed by the user. */
  background: string
  /** Free scene subject typed by the user (added after the characters). */
  sceneSubject: string
  /** The image has a style reference that goes in as image 2. */
  hasStyleRef: boolean
  /** User's own references and style references (project copies). */
  extraRefs?: RefItem[]
  maxImages?: number
}

const VIEW_ROLE: Record<string, { role: (n: string) => string; rank: number }> = {
  face: { role: (n) => `${n}, face. Keep identity exactly.`, rank: 0 },
  front: { role: (n) => `${n}, full body. Keep proportions.`, rank: 1 },
  three_quarter: { role: (n) => `${n}, three-quarter view. Keep identity exactly.`, rank: 5 },
  side: { role: (n) => `${n}, side view. Keep proportions.`, rank: 6 },
  back: { role: (n) => `${n}, back view. Keep proportions.`, rank: 7 }
}

/** Reference images for one cast member: primary views first, then outfit and equipment, then other views, then extras. */
export function memberRefs(m: CastMember, order: number, assets: Asset[]): RefItem[] {
  const ch = assets.find((a) => a.id === m.assetId)
  const out: RefItem[] = []
  if (!ch) return out
  const base = order * 10
  for (const img of ch.images) {
    const slotLabel = SLOTS.character.find((s) => s.role === img.role)?.label
    const viewLabel = img.label || slotLabel || img.role
    const v = VIEW_ROLE[img.role]
    if (v) out.push({ key: `l:${img.file}`, role: v.role(m.name), label: `${m.name}, ${viewLabel}`, priority: (v.rank < 2 ? 100 : 400) + base + v.rank, castId: m.id, assetId: ch.id, assetVersion: ch.version })
    else out.push({ key: `l:${img.file}`, role: `${m.name}, ${viewLabel}. Keep identity exactly.`, label: `${m.name}, ${viewLabel}`, priority: 500 + base, castId: m.id, assetId: ch.id, assetVersion: ch.version })
  }
  const outfit = assets.find((a) => a.id === m.outfitId)
  if (outfit) {
    const img = outfit.images.find((i) => i.role === 'front') ?? outfit.images[0]
    if (img) out.push({ key: `l:${img.file}`, role: `${m.name} outfit. Copy cut, colour and details.`, label: `${outfit.name}`, priority: 200 + base, castId: m.id, assetId: outfit.id, assetVersion: outfit.version })
  }
  for (const [i, eid] of m.equipmentIds.entries()) {
    const eq = assets.find((a) => a.id === eid)
    const img = eq && (eq.images.find((x) => x.role === 'main') ?? eq.images[0])
    if (eq && img) out.push({ key: `l:${img.file}`, role: `${m.name} equipment. ${eq.extras.placement?.trim() ? eq.extras.placement.trim().replace(/\.$/, '') : 'Carried by the character'}.${eq.extras.scale?.trim() ? ` ${eq.extras.scale.trim().replace(/\.$/, '')}.` : ''}`, label: eq.name, priority: 210 + base + i, castId: m.id, assetId: eq.id, assetVersion: eq.version })
  }
  return out
}

/** Fixed traits (word for word) plus the action, for the Subject line. */
export function memberSubject(m: CastMember, assets: Asset[]): string {
  const ch = assets.find((a) => a.id === m.assetId)
  const traits = ch?.traits.trim() ?? ''
  return [`${m.name}:`, traits ? (/[.!?]$/.test(traits) ? traits : `${traits}.`) : '', m.action.trim()].filter(Boolean).join(' ')
}

export function memberNeverChange(m: CastMember, assets: Asset[]): string[] {
  const ch = assets.find((a) => a.id === m.assetId)
  return (ch?.neverChange ?? '').split(/[,;\n]/).map((s) => s.trim().replace(/\.$/, '')).filter(Boolean)
}

/** Split into passes: one masked pass per character, or a single combined pass (for characters who touch or overlap). */
export function planScenePasses(inp: SceneInput): ScenePass[] {
  const max = inp.maxImages ?? 16
  const fixed = 1 + (inp.hasStyleRef ? 1 : 0) // base canvas and style reference
  const groups = inp.mode === 'combined' || inp.members.length < 2 ? [inp.members.map((m) => m.id)] : inp.members.map((m) => [m.id])
  return groups.map((castIds, index) => {
    const members = inp.members.filter((m) => castIds.includes(m.id))
    const items: RefItem[] = []
    for (const m of members) items.push(...memberRefs(m, inp.members.indexOf(m), inp.assets))
    // the user's own references go in after the characters, and are dropped first
    for (const [i, e] of (inp.extraRefs ?? []).entries()) items.push({ ...e, priority: 600 + i })
    const { kept, dropped } = trimReferences(items.map((it) => ({ key: it.key + '#' + it.priority, priority: it.priority })), Math.max(0, max - fixed))
    const byKey = new Map(items.map((it) => [it.key + '#' + it.priority, it]))
    const keptItems = kept.map((k) => byKey.get(k)!)
    // keep a stable order: characters back to front, each character's primary views first
    keptItems.sort((a, b) => a.priority - b.priority)
    const subjects = members.map((m) => memberSubject(m, inp.assets))
    const subject = [...subjects, inp.sceneSubject.trim()].filter(Boolean).join(' ')
    const never = [...new Set(members.flatMap((m) => memberNeverChange(m, inp.assets)))]
    return { index, castIds, refs: keptItems, dropped: dropped.map((k) => byKey.get(k)!), subject, background: inp.background, neverChange: never }
  })
}

export interface NumberedLines {
  lines: string[]
  /** Image number of each ref, same order as pass.refs. */
  numbers: number[]
}

/** "Image 1: base canvas. Edit only the masked area." and so on, numbered from the base canvas. */
export function numberLines(refs: RefItem[], hasStyleRef: boolean): NumberedLines {
  const lines = ['Image 1: base canvas. Edit only the masked area.']
  if (hasStyleRef) lines.push('Image 2: style reference. Match rendering, not content.')
  const numbers: number[] = []
  let n = lines.length
  for (const r of refs) { n++; numbers.push(n); lines.push(`Image ${n}: ${r.role}`) }
  return { lines, numbers }
}

/** The exact prompt text for one pass, as shown in the composer and sent to the model. */
export function assemblePassPrompt(pass: ScenePass, style: string, hasStyleRef: boolean): string {
  return assemblePrompt({
    style, subject: pass.subject, background: pass.background, isEdit: true,
    referenceLines: numberLines(pass.refs, hasStyleRef).lines, neverChange: pass.neverChange, noText: true, placeFigures: true
  })
}

/** Placement area as fractions of the image; coloured and numbered in the composer. */
export interface Area { x: number; y: number; w: number; h: number }

export const AREA_COLOURS = ['#7fb4ff', '#ffb454', '#7fd9a0', '#d98fff', '#ff7b7b', '#7fe0e0']

/** Spread default areas across the canvas so new characters do not start on top of each other. */
export function defaultArea(index: number, count: number): Area {
  // Tall enough for a standing figure, head to feet.
  const w = Math.min(0.5, 0.94 / Math.max(1, count)), h = 0.94
  const total = w * count
  const start = (1 - total) / 2
  return { x: start + index * w, y: 0.04, w, h }
}

/** Rounded-rectangle mask for an area, at document resolution. Corners stay in, so heads, feet and elbows are not clipped. */
export function areaMask(area: Area, docW: number, docH: number): Mask {
  const m = createMask(docW, docH)
  const x0 = area.x * docW, y0 = area.y * docH, w = area.w * docW, h = area.h * docH
  const r = Math.min(w, h) * 0.12
  const corners: [number, number, number][] = [[x0 + w - r, y0 + r, -0.25], [x0 + w - r, y0 + h - r, 0], [x0 + r, y0 + h - r, 0.25], [x0 + r, y0 + r, 0.5]]
  const pts = corners.flatMap(([cx, cy, turn]) => Array.from({ length: 9 }, (_, i) => {
    const t = (turn + i / 32) * Math.PI * 2
    return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }
  }))
  fillPolygon(m, pts)
  return m
}

/** Room a generated character gets beyond the painted area, as a fraction of the area on each side. */
export const SCENE_MARGIN = 0.08

export function growArea(a: Area, by = SCENE_MARGIN): Area {
  const x = Math.max(0, a.x - a.w * by), y = Math.max(0, a.y - a.h * by)
  return { x, y, w: Math.min(1, a.x + a.w * (1 + by)) - x, h: Math.min(1, a.y + a.h * (1 + by)) - y }
}

/** Edge fade for a scene pass: at least the user's feather, and wider on large areas so the join does not show. */
export function sceneFeather(areas: Area[], docW: number, docH: number, userPx: number): number {
  const side = Math.min(...areas.map((a) => Math.min(a.w * docW, a.h * docH)))
  return Math.max(userPx, Math.round(side * 0.04))
}

export function unionAreas(areas: Area[], docW: number, docH: number): Mask {
  const out = createMask(docW, docH)
  for (const a of areas) {
    const m = areaMask(a, docW, docH)
    for (let i = 0; i < out.data.length; i++) if (m.data[i] > out.data[i]) out.data[i] = m.data[i]
  }
  return out
}

/** Pixel rectangle an area covers, without building a mask. */
export function areaRect(a: Area, docW: number, docH: number): Rect {
  return { x: Math.round(a.x * docW), y: Math.round(a.y * docH), w: Math.max(1, Math.round(a.w * docW)), h: Math.max(1, Math.round(a.h * docH)) }
}

/** Crop size each pass would send, for cost estimates before anything is generated. */
export function passRequestSize(areas: Area[], docW: number, docH: number, padding = 0.35, featherPx = 12) {
  const rects = areas.map((a) => areaRect(a, docW, docH))
  const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y))
  const x1 = Math.max(...rects.map((r) => r.x + r.w)), y1 = Math.max(...rects.map((r) => r.y + r.h))
  const sel = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  const grown = { x: sel.x - featherPx, y: sel.y - featherPx, w: sel.w + 2 * featherPx, h: sel.h + 2 * featherPx }
  const padX = Math.ceil(grown.w * padding), padY = Math.ceil(grown.h * padding)
  const w = Math.min(docW, grown.w + 2 * padX), h = Math.min(docH, grown.h + 2 * padY)
  return { w, h }
}
