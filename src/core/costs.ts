import type { AppConfig } from './config'
import { costParts, type CostParts } from './cost'
import type { GenerationRecord } from './types'

/** One billed pass inside a step, for example one tile of an outpaint. */
export interface CostPass {
  label: string
  costUsd: number
}

/** One step of the project (one generation) with what it cost. */
export interface CostItem {
  id: string
  createdAt: number
  mode: string
  /** Short description: the subject, or the mode when there is none. */
  label: string
  documentId: string | null
  imageName: string
  model: string
  quality: string
  /** Size sent to the API (the size of one pass). */
  size: string
  status: string
  accepted: boolean
  discarded: boolean
  costUsd: number
  parts: CostParts
  inputTokens: number
  outputTokens: number
  passes: CostPass[]
  /** Project spend up to and including this step. */
  running: number
}

export interface ProjectCosts {
  items: CostItem[]
  /** What the steps still listed in History cost. */
  total: number
  /** Everything this project has cost: the listed steps plus deletedSpend. This is the running project total. */
  spent: number
  /** Spend recorded in the ledger for steps whose History entry was later deleted. */
  deletedSpend: number
  /** Cost of results that were discarded, and of requests that failed or were cancelled after being billed. */
  unused: number
  byMode: Record<string, number>
  byModel: Record<string, number>
}

export interface LedgerLike {
  ts?: number
  ref: string
  costUsd: number
  note?: string
}

const ZERO: CostParts = { output: 0, textInput: 0, imageInput: 0, total: 0 }

/**
 * Cost breakdown for a project, oldest step first, with a running total. Pure: the caller supplies the generation records,
 * the image names and the project's ledger entries (which carry the per-pass costs and the cost of deleted steps).
 */
export function buildProjectCosts(cfg: AppConfig, gens: GenerationRecord[], imageNames: Record<string, string>, ledger: LedgerLike[]): ProjectCosts {
  const ordered = [...gens].sort((a, b) => a.createdAt - b.createdAt)
  const ids = new Set(ordered.map((g) => g.id))
  const byGen = new Map<string, LedgerLike[]>()
  let deletedSpend = 0
  const assetSpend: LedgerLike[] = []
  for (const e of ledger) {
    const gid = e.ref.split('#')[0]
    if (gid.includes(':')) { assetSpend.push(e); continue } // library work billed to this project, such as an extracted item
    if (!ids.has(gid)) { deletedSpend += e.costUsd; continue }
    byGen.set(gid, [...(byGen.get(gid) ?? []), e])
  }
  let running = 0
  let unused = 0
  const byMode: Record<string, number> = {}
  const byModel: Record<string, number> = {}
  const items: CostItem[] = ordered.map((g) => {
    const rq = g.request as { params?: { model?: string; quality?: string }; sent?: { size?: { w: number; h: number } }; fit?: { request?: { w: number; h: number } } }
    const model = rq.params?.model ?? cfg.models[0]?.id ?? ''
    const size = rq.sent?.size ?? rq.fit?.request
    const parts = g.usage ? costParts(cfg, model, g.usage) : { ...ZERO, total: g.costUsd }
    const entries = byGen.get(g.id) ?? []
    const passes = entries.length > 1 || entries.some((e) => e.ref.includes('#')) ? entries.map((e, i) => ({ label: e.note ?? `Pass ${i + 1}`, costUsd: e.costUsd })) : []
    running += g.costUsd
    if (g.discarded || g.status === 'failed' || g.status === 'cancelled') unused += g.costUsd
    byMode[g.mode] = (byMode[g.mode] ?? 0) + g.costUsd
    byModel[model] = (byModel[model] ?? 0) + g.costUsd
    return {
      id: g.id, createdAt: g.createdAt, mode: g.mode,
      label: (g.fields.subject || g.fields.background || '').split('\n')[0].slice(0, 80),
      documentId: g.documentId, imageName: (g.documentId && imageNames[g.documentId]) || '',
      model, quality: rq.params?.quality ?? '', size: size ? `${size.w}×${size.h}` : '',
      status: g.status, accepted: g.accepted, discarded: g.discarded, costUsd: g.costUsd, parts,
      inputTokens: g.usage?.inputTokens ?? 0, outputTokens: g.usage?.outputTokens ?? 0, passes, running
    }
  })
  // Library work billed to this project (for example "extract clothing") is a step of its own.
  for (const e of assetSpend) {
    items.push({
      id: e.ref, createdAt: e.ts ?? 0, mode: e.ref.split(':')[1] ?? 'library', label: 'Library item', documentId: null, imageName: '', model: '', quality: '', size: '',
      status: 'done', accepted: true, discarded: false, costUsd: e.costUsd, parts: { ...ZERO, total: e.costUsd }, inputTokens: 0, outputTokens: 0, passes: [], running: 0
    })
    byMode[e.ref.split(':')[1] ?? 'library'] = (byMode[e.ref.split(':')[1] ?? 'library'] ?? 0) + e.costUsd
  }
  items.sort((a, b) => a.createdAt - b.createdAt)
  running = 0
  for (const it of items) { running += it.costUsd; it.running = running }
  return { items, total: running, spent: running + deletedSpend, deletedSpend, unused, byMode, byModel }
}
