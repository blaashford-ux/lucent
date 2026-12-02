import { DEFAULT_LIMITS, fitLegalSize, type SizeFit } from './size'
import { createMask, type Mask, type Rect } from './mask'

export type HAnchor = 'left' | 'center' | 'right'
export type VAnchor = 'top' | 'middle' | 'bottom'

export interface Expand {
  /** Target canvas size. */
  w: number
  h: number
  ax: HAnchor
  ay: VAnchor
  /** Free placement of the original, used when the anchor is dragged by hand. */
  custom?: { x: number; y: number }
}

/** Where the original image sits on the larger canvas. */
export function placeOriginal(origW: number, origH: number, e: Expand): { x: number; y: number } {
  if (e.custom) return { x: clamp(Math.round(e.custom.x), 0, e.w - origW), y: clamp(Math.round(e.custom.y), 0, e.h - origH) }
  const x = e.ax === 'left' ? 0 : e.ax === 'right' ? e.w - origW : Math.floor((e.w - origW) / 2)
  const y = e.ay === 'top' ? 0 : e.ay === 'bottom' ? e.h - origH : Math.floor((e.h - origH) / 2)
  return { x, y }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export type Side = 'top' | 'bottom' | 'left' | 'right'

export interface Tile {
  side: Side
  /** New pixels this pass fills. */
  fill: Rect
}

export interface OutpaintPlan {
  canvas: { w: number; h: number }
  original: Rect
  tiles: Tile[]
  /** Sides that need new pixels, in the order they are worked. */
  sides: Side[]
}

export interface PlanOptions {
  /** Largest new-pixel block per pass, per edge. Default 1344, so window plus overlap stays within 1536. */
  maxFill?: number
  /**
   * Largest new-pixel depth per pass, measured outwards from the known pixels. Default 640. A deep empty strip beside a thin
   * sliver of real picture makes the model invent a whole new scene (often a second copy of the subject), so deep
   * extensions are done in several shallower passes that each see plenty of real picture.
   */
  maxDepth?: number
}

export const DEFAULT_MAX_DEPTH = 640
/** How much real picture each pass is shown beside the new area. The blend band (overlap) is only a part of it. */
export const DEFAULT_CONTEXT = 512

/**
 * Split the new area into passes, one side at a time: top and bottom strips first, then full-height left and right
 * strips, so corners are generated with neighbours already in place. Each pass fills at most maxFill x maxFill pixels,
 * working outwards, so every pass sees finished pixels next to it.
 */
export function planOutpaint(origW: number, origH: number, e: Expand, o: PlanOptions = {}): OutpaintPlan {
  const max = Math.max(256, o.maxFill ?? 1344)
  const maxDepth = Math.max(256, Math.min(max, o.maxDepth ?? DEFAULT_MAX_DEPTH))
  const { x: ox, y: oy } = placeOriginal(origW, origH, e)
  const original: Rect = { x: ox, y: oy, w: origW, h: origH }
  const tiles: Tile[] = []
  const sides: Side[] = []

  const chunks = (start: number, len: number, cap = max): [number, number][] => {
    const n = Math.max(1, Math.ceil(len / cap))
    const size = Math.ceil(len / n)
    const out: [number, number][] = []
    for (let i = 0; i < n; i++) out.push([start + i * size, Math.min(size, len - i * size)])
    return out
  }

  const add = (side: Side, depthRange: [number, number][], lenRange: [number, number][], horizontal: boolean) => {
    for (const [d0, dl] of depthRange)
      for (const [l0, ll] of lenRange)
        tiles.push({ side, fill: horizontal ? { x: l0, y: d0, w: ll, h: dl } : { x: d0, y: l0, w: dl, h: ll } })
    sides.push(side)
  }

  const topDepth = oy, bottomDepth = e.h - (oy + origH), leftDepth = ox, rightDepth = e.w - (ox + origW)
  // depth chunks run outward from the original
  if (topDepth > 0) add('top', chunks(0, topDepth, maxDepth).reverse(), chunks(ox, origW), true)
  if (bottomDepth > 0) add('bottom', chunks(oy + origH, bottomDepth, maxDepth), chunks(ox, origW), true)
  if (leftDepth > 0) add('left', chunks(0, leftDepth, maxDepth).reverse(), chunks(0, e.h), false)
  if (rightDepth > 0) add('right', chunks(ox + origW, rightDepth, maxDepth), chunks(0, e.h), false)
  return { canvas: { w: e.w, h: e.h }, original, tiles, sides }
}

/** Where the new pixels of a pass lie, in words, for the prompt: "above the visible image". */
export const SIDE_WORDS: Record<Side, string> = { top: 'above', bottom: 'below', left: 'to the left of', right: 'to the right of' }

/** Human description of the passes: "Two passes: left side, then right side." */
export function describePlan(p: OutpaintPlan): string {
  const n = p.tiles.length
  if (n === 0) return 'Nothing to fill: the target is the same size as the image.'
  const sides = p.sides.join(', then ')
  const nums = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']
  const word = n < nums.length ? nums[n] : String(n)
  return `${word} pass${n === 1 ? '' : 'es'}: ${sides}${p.sides.length === 1 ? ' side' : ''}.`
}

export interface TileWindow {
  /** Region of the canvas sent to the API. */
  rect: Rect
  fit: SizeFit
}

/**
 * Window for one pass: the fill area plus `overlap` of context on every side, grown towards whatever room the canvas has
 * until its shape is legal (ratio at most 3:1, at least the minimum pixel count). Extra context is harmless because only the
 * fill area and the overlap band are ever written back.
 */
export function windowFor(fill: Rect, canvasW: number, canvasH: number, overlap = 96, context = Math.max(overlap, DEFAULT_CONTEXT)): TileWindow {
  const pad = Math.max(overlap, context)
  let x0 = Math.max(0, fill.x - pad), y0 = Math.max(0, fill.y - pad)
  let x1 = Math.min(canvasW, fill.x + fill.w + pad), y1 = Math.min(canvasH, fill.y + fill.h + pad)
  const L = DEFAULT_LIMITS
  const grow = (axis: 'x' | 'y', need: number) => {
    // take the extra room evenly from both sides, then from whichever side still has room
    for (let i = 0; i < 4 && need > 0; i++) {
      const lo = axis === 'x' ? x0 : y0
      const hi = axis === 'x' ? canvasW - x1 : canvasH - y1
      const takeLo = Math.min(lo, Math.ceil(need / 2)), takeHi = Math.min(hi, need - takeLo)
      if (axis === 'x') { x0 -= takeLo; x1 += takeHi } else { y0 -= takeLo; y1 += takeHi }
      need -= takeLo + takeHi
      if (takeLo + takeHi === 0) break
    }
  }
  const ratioNeeded = () => {
    const w = x1 - x0, h = y1 - y0
    if (w / h > L.maxRatio) grow('y', Math.ceil(w / L.maxRatio) - h)
    else if (h / w > L.maxRatio) grow('x', Math.ceil(h / L.maxRatio) - w)
  }
  ratioNeeded()
  for (let guard = 0; guard < 6 && (x1 - x0) * (y1 - y0) < L.minPixels; guard++) {
    const w = x1 - x0, h = y1 - y0
    const s = Math.sqrt(L.minPixels / (w * h))
    grow('x', Math.ceil(w * s) - w)
    grow('y', Math.ceil(h * s) - h)
    ratioNeeded()
  }
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  return { rect, fit: fitLegalSize(rect.w, rect.h) }
}

const smooth = (t: number) => t * t * (3 - 2 * t)

/** Distance from a point to a rectangle (0 inside). */
function rectDistance(x: number, y: number, r: Rect): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.w - 1))
  const dy = Math.max(r.y - y, 0, y - (r.y + r.h - 1))
  return Math.hypot(dx, dy)
}

export interface TileMasks {
  /** Compositing alpha (window-sized): 255 in the fill area, a feathered ramp over the overlap band, else 0. */
  alpha: Mask
  /** Pixels the model should regenerate: the fill area, the band, and any still-unknown area. 255 = regenerate. */
  regenerate: Mask
}

/**
 * Masks for one pass. `known` is canvas-sized: 255 where pixels already exist (the original or an earlier pass).
 * Only the overlap band is feathered; known pixels further than `overlap` from the fill area are never touched.
 */
export function tileMasks(window: Rect, fill: Rect, known: Mask, overlap = 96): TileMasks {
  const alpha = createMask(window.w, window.h)
  const regenerate = createMask(window.w, window.h)
  for (let y = 0; y < window.h; y++) {
    for (let x = 0; x < window.w; x++) {
      const cx = window.x + x, cy = window.y + y
      const o = y * window.w + x
      const inFill = cx >= fill.x && cx < fill.x + fill.w && cy >= fill.y && cy < fill.y + fill.h
      const isKnown = known.data[cy * known.w + cx] > 0
      if (inFill) { alpha.data[o] = 255; regenerate.data[o] = 255; continue }
      if (!isKnown) { regenerate.data[o] = 255; continue } // future pass: let the model fill it, but do not keep it
      const d = rectDistance(cx, cy, fill)
      if (d < overlap) {
        alpha.data[o] = Math.round(255 * (1 - smooth(d / overlap)))
        regenerate.data[o] = 255
      }
    }
  }
  return { alpha, regenerate }
}
