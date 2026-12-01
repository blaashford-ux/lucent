import { useSyncExternalStore } from 'react'
import { api, fileUrl } from '../api'
import { cachedImage, loadImage } from './images'
import { useApp } from '../store'
import { useTools } from './../tools'

/**
 * Restore brush: paints the original back by erasing the selected (edited) layer where you brush,
 * so the layers below show through. The layer's pixels are saved as a NEW file; the previous file stays on disk.
 */
class RestoreEngine {
  working: { layerId: string; canvas: HTMLCanvasElement; x: number; y: number; last: { x: number; y: number } | null } | null = null
  version = 0
  private ls = new Set<() => void>()
  subscribe = (fn: () => void) => { this.ls.add(fn); return () => this.ls.delete(fn) }
  getVersion = () => this.version
  private bump() { this.version++; this.ls.forEach((l) => l()) }

  /** Why the brush cannot be used on the selected layer, or '' when it can. */
  blocker(): string {
    const { doc, selectedLayer } = useApp.getState()
    if (!doc?.layers.length) return 'Open or generate an image first.'
    const i = doc.layers.findIndex((l) => l.id === selectedLayer)
    if (i < 0) return 'Select the edited layer first.'
    if (i === 0) return 'The bottom layer is the original. Select an edit layer above it, then paint to bring the original back.'
    return ''
  }

  begin(): boolean {
    const { doc, selectedLayer } = useApp.getState()
    const layer = doc?.layers.find((l) => l.id === selectedLayer)
    if (!layer || this.blocker()) return false
    const img = cachedImage(layer.file)
    if (!img) return false
    const canvas = document.createElement('canvas')
    canvas.width = layer.width
    canvas.height = layer.height
    canvas.getContext('2d')!.drawImage(img, 0, 0)
    this.working = { layerId: layer.id, canvas, x: layer.x, y: layer.y, last: null }
    return true
  }

  private stamp(g: CanvasRenderingContext2D, x: number, y: number, r: number, hardness: number) {
    const grad = g.createRadialGradient(x, y, r * hardness, x, y, r)
    grad.addColorStop(0, 'rgba(0,0,0,1)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
  }

  strokeTo(docX: number, docY: number) {
    const w = this.working
    if (!w) return
    const t = useTools.getState()
    const r = Math.max(1, t.brushSize / 2)
    const hardness = Math.max(0.15, Math.min(1, 1 - t.feather / (2 * r)))
    const g = w.canvas.getContext('2d')!
    g.globalCompositeOperation = 'destination-out'
    const x = docX - w.x, y = docY - w.y
    const from = w.last ?? { x, y }
    const dist = Math.hypot(x - from.x, y - from.y)
    const n = Math.max(1, Math.ceil(dist / Math.max(1, r / 4)))
    for (let i = 0; i <= n; i++) this.stamp(g, from.x + ((x - from.x) * i) / n, from.y + ((y - from.y) * i) / n, r, hardness)
    w.last = { x, y }
    this.bump()
  }

  async end() {
    const w = this.working
    if (!w) return
    const store = useApp.getState()
    const layer = store.doc?.layers.find((l) => l.id === w.layerId)
    try {
      const blob = await new Promise<Blob | null>((res) => w.canvas.toBlob(res, 'image/png'))
      if (!blob || !layer) return
      const { file } = await api.invoke('layer:replacePixels', { data: await blob.arrayBuffer(), name: `${layer.name}-restored` })
      await loadImage(file)
      store.mutateDoc('Restore brush', (d) => { d.layers.find((l) => l.id === w.layerId)!.file = file })
    } finally {
      this.working = null
      this.bump()
    }
  }
}

export const restore = new RestoreEngine()

export function useRestoreFrame(layerId: string): HTMLCanvasElement | null {
  useSyncExternalStore(restore.subscribe, restore.getVersion)
  return restore.working?.layerId === layerId ? restore.working.canvas : null
}

void fileUrl
