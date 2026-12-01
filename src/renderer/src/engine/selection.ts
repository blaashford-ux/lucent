import { useSyncExternalStore } from 'react'
import {
  bounds, cloneMask, combineInto, createMask, fillPolygon, fillRect, floodSelect, invert, morph, selectAll, strokeSegment, unionRect,
  type Combine, type Mask, type Rect
} from '@core/mask'
import type { HistoryEntry } from '../store'
import { loadImage } from './images'

/** Region bytes saved for undo: only the part of the mask an operation touched. */
interface Patch {
  rect: Rect
  data: Uint8Array
}

function takePatch(m: Mask, r: Rect): Patch {
  const data = new Uint8Array(r.w * r.h)
  for (let y = 0; y < r.h; y++) data.set(m.data.subarray((r.y + y) * m.w + r.x, (r.y + y) * m.w + r.x + r.w), y * r.w)
  return { rect: r, data }
}

function putPatch(m: Mask, p: Patch) {
  for (let y = 0; y < p.rect.h; y++) m.data.set(p.data.subarray(y * p.rect.w, (y + 1) * p.rect.w), (p.rect.y + y) * m.w + p.rect.x)
}

/**
 * Holds the selection mask for the open image, the tinted overlay canvas, and undoable operations.
 * Lives outside React so painting never re-renders the UI.
 */
class SelectionEngine {
  docId: string | null = null
  mask: Mask = createMask(1, 1)
  overlay: HTMLCanvasElement = document.createElement('canvas')
  private ctx = this.overlay.getContext('2d', { willReadFrequently: true })!
  private listeners = new Set<() => void>()
  version = 0
  color = [127, 180, 255]
  opacity = 0.45
  private push: (e: HistoryEntry) => void = () => undefined
  /** Selections kept per image so switching images does not lose them. */
  private store = new Map<string, Mask>()
  private snapshot: Mask | null = null
  private dirty: Rect | null = null

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getVersion = () => this.version
  private pending = false
  private bump() {
    this.pending = false
    this.version++
    this.listeners.forEach((l) => l())
  }
  /** During a stroke notify listeners at most once per frame, so React does not re-render for every pointer event. */
  private bumpSoft() {
    if (this.pending) return
    this.pending = true
    requestAnimationFrame(() => { if (this.pending) this.bump() })
  }

  setHistory(push: (e: HistoryEntry) => void) {
    this.push = push
  }

  /** Switch to an image. Keeps one mask per image, resized only if the canvas size changed. */
  /** The overlay canvas is shown at most this many pixels on its long side; the mask itself stays full resolution. */
  private scale = 1
  attach(docId: string | null, w: number, h: number) {
    if (this.docId) this.store.set(this.docId, this.mask)
    this.docId = docId
    if (!docId) return
    const kept = this.store.get(docId)
    this.mask = kept && kept.w === w && kept.h === h ? kept : createMask(w, h)
    this.boundsCache = undefined
    this.scale = Math.min(1, 2048 / Math.max(w, h))
    this.overlay.width = Math.max(1, Math.ceil(w * this.scale))
    this.overlay.height = Math.max(1, Math.ceil(h * this.scale))
    this.repaint()
    this.bump()
  }

  setColor(hex: string) {
    const n = parseInt(hex.replace('#', ''), 16)
    this.color = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    this.repaint()
    this.bump()
  }
  setOpacity(o: number) {
    this.opacity = o
    this.repaint()
    this.bump()
  }

  /** Cached: scanning a 3840 x 3840 mask on every render would cost tens of ms. Exact after each operation. */
  private boundsCache: Rect | null | undefined = undefined
  bounds(): Rect | null {
    if (this.boundsCache === undefined) this.boundsCache = bounds(this.mask)
    return this.boundsCache
  }
  isEmpty() {
    return !this.bounds()
  }

  private paintRect(r: Rect) {
    if (r.w <= 0 || r.h <= 0) return
    const k = this.scale
    // display-space rectangle covering the dirty region
    const dx0 = Math.max(0, Math.floor(r.x * k) - 1), dy0 = Math.max(0, Math.floor(r.y * k) - 1)
    const dx1 = Math.min(this.overlay.width, Math.ceil((r.x + r.w) * k) + 1), dy1 = Math.min(this.overlay.height, Math.ceil((r.y + r.h) * k) + 1)
    const dw = dx1 - dx0, dh = dy1 - dy0
    if (dw <= 0 || dh <= 0) return
    const img = this.ctx.createImageData(dw, dh)
    const [cr, cg, cb] = this.color
    const m = this.mask
    const step = 1 / k
    for (let y = 0; y < dh; y++) {
      const sy = Math.min(m.h - 1, Math.floor((dy0 + y + 0.5) * step))
      for (let x = 0; x < dw; x++) {
        const sx = Math.min(m.w - 1, Math.floor((dx0 + x + 0.5) * step))
        const v = m.data[sy * m.w + sx]
        const o = (y * dw + x) * 4
        img.data[o] = cr; img.data[o + 1] = cg; img.data[o + 2] = cb
        img.data[o + 3] = Math.round(v * this.opacity)
      }
    }
    this.ctx.putImageData(img, dx0, dy0)
  }
  repaint() {
    if (this.mask.w > 1) this.paintRect({ x: 0, y: 0, w: this.mask.w, h: this.mask.h })
  }

  // ---- strokes: many small changes, one undo step
  beginStroke() {
    this.snapshot = cloneMask(this.mask)
    this.dirty = null
  }
  strokeTo(x0: number, y0: number, x1: number, y1: number, radius: number, mode: 'add' | 'subtract') {
    const r = strokeSegment(this.mask, x0, y0, x1, y1, radius, mode)
    if (r) {
      this.dirty = unionRect(this.dirty, r)
      if (mode === 'add') this.boundsCache = unionRect(this.boundsCache ?? null, r)
      this.paintRect(r)
      this.bumpSoft()
    }
  }
  endStroke(label: string) {
    this.commit(label)
    this.boundsCache = undefined
    this.bump()
  }

  private commit(label: string) {
    const snap = this.snapshot
    const rect = this.dirty
    this.snapshot = null
    this.dirty = null
    if (!snap || !rect) return
    const before = takePatch(snap, rect)
    const after = takePatch(this.mask, rect)
    const id = this.docId
    const apply = (p: Patch) => () => {
      if (this.docId !== id) return
      this.boundsCache = undefined
      putPatch(this.mask, p)
      this.paintRect(p.rect)
      this.bump()
    }
    this.push({ label, undo: apply(before), redo: apply(after) })
  }

  /** Run a whole-mask or shape operation as one undo step. */
  apply(label: string, fn: (m: Mask) => Rect | null) {
    this.beginStroke()
    this.boundsCache = undefined
    const r = fn(this.mask)
    this.dirty = r
    if (r) this.paintRect(r)
    this.commit(label)
    this.bump()
  }

  // ---- operations
  shape(label: string, pts: { x: number; y: number }[], mode: Combine) {
    this.apply(label, (m) => {
      const tmp = createMask(m.w, m.h)
      const r = fillPolygon(tmp, pts)
      if (!r) return null
      if (mode === 'replace') { const all = { x: 0, y: 0, w: m.w, h: m.h }; combineInto(m, tmp, 'replace', all); return all }
      combineInto(m, tmp, mode, r)
      return r
    })
  }
  rect(r: Rect, mode: Combine) {
    this.apply('Rectangle select', (m) => {
      const tmp = createMask(m.w, m.h)
      fillRect(tmp, r)
      const all = { x: 0, y: 0, w: m.w, h: m.h }
      combineInto(m, tmp, mode, mode === 'replace' ? all : undefined)
      return all
    })
  }
  flood(rgba: Uint8ClampedArray, x: number, y: number, tol: number, mode: Combine) {
    this.apply('Fill select', (m) => {
      const tmp = floodSelect(rgba, m.w, m.h, Math.floor(x), Math.floor(y), tol)
      const all = { x: 0, y: 0, w: m.w, h: m.h }
      combineInto(m, tmp, mode, all)
      return all
    })
  }
  selectAll() {
    this.apply('Select all', (m) => { selectAll(m); return { x: 0, y: 0, w: m.w, h: m.h } })
  }
  clear() {
    if (this.isEmpty()) return
    this.apply('Clear selection', (m) => { m.data.fill(0); return { x: 0, y: 0, w: m.w, h: m.h } })
  }
  invert() {
    this.apply('Invert selection', (m) => { invert(m); return { x: 0, y: 0, w: m.w, h: m.h } })
  }
  grow(n: number) {
    this.apply(n > 0 ? 'Grow selection' : 'Shrink selection', (m) => { morph(m, n); return { x: 0, y: 0, w: m.w, h: m.h } })
  }
  /** Restore a selection saved with a history item (a one-channel PNG at document size). */
  async loadFromFile(rel: string) {
    const img = await loadImage(rel)
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(img, 0, 0)
    const px = g.getImageData(0, 0, c.width, c.height).data
    if (c.width !== this.mask.w || c.height !== this.mask.h) throw new Error('The saved selection does not match this image size.')
    this.apply('Restore selection', (m) => {
      for (let i = 0; i < m.data.length; i++) m.data[i] = px[i * 4]
      return { x: 0, y: 0, w: m.w, h: m.h }
    })
  }
  /** Raw bytes to send to the main process. */
  toTransfer(): { w: number; h: number; data: ArrayBuffer } {
    return { w: this.mask.w, h: this.mask.h, data: this.mask.data.slice().buffer }
  }
}

export const selection = new SelectionEngine()

/** Re-render when the selection changes (bounds readout, hints, enabled buttons). */
export function useSelectionVersion() {
  return useSyncExternalStore(selection.subscribe, selection.getVersion)
}
