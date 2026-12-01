import { useSyncExternalStore } from 'react'
import type { Rect } from '@core/mask'
import type { HistoryEntry } from '../store'

export type MarkupKind = 'pen' | 'circle' | 'arrow'
export interface Pt { x: number; y: number }

/** Annotation canvas (circles, arrows, scribbles) sent as `markup` instead of a mask. Document-sized, transparent. */
class MarkupEngine {
  docId: string | null = null
  canvas: HTMLCanvasElement = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  version = 0
  color = '#ff2d2d'
  width = 6
  private listeners = new Set<() => void>()
  private store = new Map<string, HTMLCanvasElement>()
  private push: (e: HistoryEntry) => void = () => undefined

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  getVersion = () => this.version
  private bump() { this.version++; this.listeners.forEach((l) => l()) }
  setHistory(push: (e: HistoryEntry) => void) { this.push = push }

  attach(docId: string | null, w: number, h: number) {
    if (this.docId) this.store.set(this.docId, this.canvas)
    this.docId = docId
    if (!docId) return
    const kept = this.store.get(docId)
    if (kept && kept.width === w && kept.height === h) {
      this.canvas = kept
    } else {
      this.canvas = document.createElement('canvas')
      this.canvas.width = w
      this.canvas.height = h
    }
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
    this.bump()
  }

  isEmpty(): boolean {
    const { width: w, height: h } = this.canvas
    if (w < 2) return true
    // sample in strips so a 3840x3840 canvas is not read in one go
    for (let y = 0; y < h; y += 256) {
      const d = this.ctx.getImageData(0, y, w, Math.min(256, h - y)).data
      for (let i = 3; i < d.length; i += 4) if (d[i]) return false
    }
    return true
  }

  private draw(kind: MarkupKind, pts: Pt[]) {
    const c = this.ctx
    c.save()
    c.strokeStyle = c.fillStyle = this.color
    c.lineWidth = this.width
    c.lineCap = c.lineJoin = 'round'
    if (kind === 'pen') {
      c.beginPath()
      pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
      if (pts.length === 1) c.lineTo(pts[0].x + 0.01, pts[0].y)
      c.stroke()
    } else if (kind === 'circle') {
      const a = pts[0], b = pts[pts.length - 1]
      c.beginPath()
      c.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(1, Math.abs(b.x - a.x) / 2), Math.max(1, Math.abs(b.y - a.y) / 2), 0, 0, Math.PI * 2)
      c.stroke()
    } else {
      const a = pts[0], b = pts[pts.length - 1]
      const ang = Math.atan2(b.y - a.y, b.x - a.x)
      const head = Math.max(14, this.width * 4)
      c.beginPath()
      c.moveTo(a.x, a.y)
      c.lineTo(b.x, b.y)
      c.moveTo(b.x, b.y)
      c.lineTo(b.x - head * Math.cos(ang - Math.PI / 7), b.y - head * Math.sin(ang - Math.PI / 7))
      c.moveTo(b.x, b.y)
      c.lineTo(b.x - head * Math.cos(ang + Math.PI / 7), b.y - head * Math.sin(ang + Math.PI / 7))
      c.stroke()
    }
    c.restore()
  }

  private rectOf(pts: Pt[]): Rect {
    const pad = this.width * 4 + 8
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y)
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad)), y0 = Math.max(0, Math.floor(Math.min(...ys) - pad))
    const x1 = Math.min(this.canvas.width, Math.ceil(Math.max(...xs) + pad)), y1 = Math.min(this.canvas.height, Math.ceil(Math.max(...ys) + pad))
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
  }

  /** Commit a finished shape as one undo step. */
  commit(kind: MarkupKind, pts: Pt[]) {
    if (!pts.length) return
    const r = this.rectOf(pts)
    const before = this.ctx.getImageData(r.x, r.y, r.w, r.h)
    this.draw(kind, pts)
    const after = this.ctx.getImageData(r.x, r.y, r.w, r.h)
    const id = this.docId
    const put = (d: ImageData) => () => {
      if (this.docId !== id) return
      this.ctx.putImageData(d, r.x, r.y)
      this.bump()
    }
    this.push({ label: `Markup ${kind}`, undo: put(before), redo: put(after) })
    this.bump()
  }

  clear() {
    const { width: w, height: h } = this.canvas
    if (this.isEmpty()) return
    const before = this.ctx.getImageData(0, 0, w, h)
    this.ctx.clearRect(0, 0, w, h)
    const id = this.docId
    this.push({
      label: 'Clear markup',
      undo: () => { if (this.docId === id) { this.ctx.putImageData(before, 0, 0); this.bump() } },
      redo: () => { if (this.docId === id) { this.ctx.clearRect(0, 0, w, h); this.bump() } }
    })
    this.bump()
  }

  async toPng(): Promise<ArrayBuffer> {
    const blob = await new Promise<Blob | null>((res) => this.canvas.toBlob(res, 'image/png'))
    if (!blob) throw new Error('Could not read the markup.')
    return blob.arrayBuffer()
  }
}

export const markup = new MarkupEngine()

export function useMarkupVersion() {
  return useSyncExternalStore(markup.subscribe, markup.getVersion)
}
