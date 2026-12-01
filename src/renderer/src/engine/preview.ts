import { useSyncExternalStore } from 'react'
import type { Pt } from './markup'

/** Transient canvas state (brush cursor, shapes being drawn). External so pointer moves never re-render the whole UI. */
export interface Preview {
  cursor: Pt | null
  shape: null | { kind: 'rect' | 'lasso' | 'polygon' | 'pen' | 'circle' | 'arrow'; pts: Pt[]; closed?: boolean }
  /** Layer being dragged with the Move tool. */
  moveDelta: { id: string; dx: number; dy: number } | null
}

class PreviewStore {
  value: Preview = { cursor: null, shape: null, moveDelta: null }
  private ls = new Set<() => void>()
  subscribe = (fn: () => void) => { this.ls.add(fn); return () => this.ls.delete(fn) }
  get = () => this.value
  set(p: Partial<Preview>) {
    this.value = { ...this.value, ...p }
    this.ls.forEach((l) => l())
  }
}

export const preview = new PreviewStore()
export const usePreview = () => useSyncExternalStore(preview.subscribe, preview.get)
