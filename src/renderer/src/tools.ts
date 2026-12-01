import { create } from 'zustand'

export type MarkupKind = 'pen' | 'circle' | 'arrow'
export type Tool = 'brush' | 'eraser' | 'move' | 'rect' | 'lasso' | 'polygon' | 'fill' | 'markup' | 'restore'

interface ToolStore {
  tool: Tool
  brushSize: number
  feather: number
  overlayOpacity: number
  tolerance: number
  growBy: number
  markupKind: MarkupKind
  penPressure: boolean
  setTool: (t: Tool) => void
  setBrushSize: (n: number) => void
  setFeather: (n: number) => void
  set: (p: Partial<ToolStore>) => void
}

export const useTools = create<ToolStore>((set) => ({
  tool: 'move',
  brushSize: 48,
  feather: 12,
  overlayOpacity: 0.45,
  tolerance: 24,
  growBy: 8,
  markupKind: 'pen',
  penPressure: true,
  set: (p) => set(p),
  setTool: (tool) => set({ tool }),
  setBrushSize: (n) => set({ brushSize: Math.min(500, Math.max(1, Math.round(n))) }),
  setFeather: (feather) => set({ feather: Math.min(200, Math.max(0, Math.round(feather))) })
}))
