export type AssetType = 'character' | 'clothing' | 'equipment' | 'background' | 'style'
export const ASSET_TYPES: AssetType[] = ['character', 'clothing', 'equipment', 'background', 'style']
export const TYPE_LABEL: Record<AssetType, string> = {
  character: 'Characters', clothing: 'Clothing', equipment: 'Equipment', background: 'Backgrounds', style: 'Styles'
}
export const TYPE_SINGULAR: Record<AssetType, string> = {
  character: 'character', clothing: 'clothing item', equipment: 'equipment item', background: 'background', style: 'style'
}

export interface SlotDef {
  role: string
  label: string
}

/** The labelled view slots of each asset type. A slot role can also be added dynamically (expressions, extra angles). */
export const SLOTS: Record<AssetType, SlotDef[]> = {
  character: [
    { role: 'face', label: 'Face' }, { role: 'front', label: 'Front' }, { role: 'three_quarter', label: '3/4' },
    { role: 'side', label: 'Side' }, { role: 'back', label: 'Back' }
  ],
  clothing: [{ role: 'front', label: 'Front' }, { role: 'back', label: 'Back' }, { role: 'detail', label: 'Detail' }],
  equipment: [{ role: 'main', label: 'Main view' }, { role: 'alt', label: 'Other angle' }, { role: 'detail', label: 'Detail' }],
  background: [{ role: 'plate', label: 'Master plate' }, { role: 'angle_1', label: 'Angle 2' }, { role: 'angle_2', label: 'Angle 3' }, { role: 'light_1', label: 'Lighting variant' }],
  style: [{ role: 'ref_1', label: 'Reference 1' }, { role: 'ref_2', label: 'Reference 2' }, { role: 'ref_3', label: 'Reference 3' }, { role: 'ref_4', label: 'Reference 4' }]
}

export interface AssetImage {
  id: string
  assetId: string
  role: string
  /** Path relative to the library folder. */
  file: string
  label: string
  primary: boolean
  createdAt: number
}

export interface AssetExtras {
  /** Character: default outfit (a clothing asset id) and equipment ids. */
  outfitId?: string
  equipmentIds?: string[]
  /** Equipment: which hand or where it is worn, and a scale note. */
  placement?: string
  scale?: string
  /** Clothing: materials and colours. */
  materials?: string
  colours?: string
  /** Style: the paragraph describing it. */
  paragraph?: string
}

export interface Asset {
  id: string
  type: AssetType
  name: string
  /** Fixed traits: sent word for word with every request that uses this asset. */
  traits: string
  neverChange: string
  extras: AssetExtras
  version: number
  createdAt: number
  updatedAt: number
  images: AssetImage[]
}

/** Slots for display: the type's fixed slots, then any extra roles the asset has. */
export function slotsFor(a: Pick<Asset, 'type' | 'images'>): SlotDef[] {
  const fixed = SLOTS[a.type]
  const extra: SlotDef[] = []
  for (const i of a.images) if (!fixed.some((s) => s.role === i.role) && !extra.some((s) => s.role === i.role)) extra.push({ role: i.role, label: i.label || i.role })
  return [...fixed, ...extra]
}

export function viewsFilled(a: Pick<Asset, 'type' | 'images'>): { filled: number; total: number } {
  const fixed = SLOTS[a.type]
  return { filled: fixed.filter((s) => a.images.some((i) => i.role === s.role)).length, total: fixed.length }
}

export function viewsLabel(a: Pick<Asset, 'type' | 'images' | 'version'>): string {
  const { filled, total } = viewsFilled(a)
  const extras = a.images.filter((i) => !SLOTS[a.type].some((s) => s.role === i.role)).length
  const base = filled === 0 ? 'no views yet' : filled === total ? `${filled} of ${total} views` : filled === 1 && a.images[0]?.role === SLOTS[a.type][0].role ? `${SLOTS[a.type][0].label.toLowerCase()} only` : `${filled} of ${total} views`
  return `v${a.version}, ${base}${extras ? ` + ${extras} more` : ''}`
}

/**
 * Pick reference images for a request under the 16-image limit. Primary views come first; extra views are dropped first,
 * and what was dropped is reported so the user can see it.
 */
export function trimReferences(items: { key: string; priority: number }[], max: number): { kept: string[]; dropped: string[] } {
  const sorted = [...items].sort((a, b) => a.priority - b.priority)
  return { kept: sorted.slice(0, max).map((i) => i.key), dropped: sorted.slice(max).map((i) => i.key) }
}
