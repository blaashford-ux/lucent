import { bounds, clipRect, cropMask, feather, type Mask, type Rect } from './mask'
import { fitLegalSize, type SizeFit } from './size'

export interface InpaintPlan {
  /** Region of the document sent to the API, selection plus feather plus context padding. */
  crop: Rect
  /** Size actually requested for that crop. */
  fit: SizeFit
  /** Selection bounding box in document coordinates. */
  selection: Rect
}

export interface PlanOptions {
  /** Context padding as a fraction of the selection size on each side. Default 0.35. */
  padding?: number
  /** Feather radius in pixels. */
  featherPx?: number
}

/** Steps 1 and 2 of the inpaint pipeline: bounding box + context padding, fitted to a legal API size. */
export function planInpaint(mask: Mask, docW: number, docH: number, o: PlanOptions = {}): InpaintPlan | null {
  const sel = bounds(mask)
  return sel ? planInpaintFromBounds(sel, docW, docH, o) : null
}

/** Same plan from already-known selection bounds, so a screen can predict the request size without scanning the mask. */
export function planInpaintFromBounds(sel: Rect, docW: number, docH: number, o: PlanOptions = {}): InpaintPlan {
  const pad = o.padding ?? 0.35
  const f = Math.ceil(o.featherPx ?? 0)
  const grown = { x: sel.x - f, y: sel.y - f, w: sel.w + 2 * f, h: sel.h + 2 * f }
  const padX = Math.ceil(grown.w * pad)
  const padY = Math.ceil(grown.h * pad)
  const crop = clipRect({ x: grown.x - padX, y: grown.y - padY, w: grown.w + 2 * padX, h: grown.h + 2 * padY }, docW, docH)
  const fit = fitLegalSize(crop.w, crop.h)
  return { crop, fit, selection: sel }
}

/** Alpha for compositing: the selection cropped to the plan and feathered. 0 outside the feather reach. */
export function compositeAlpha(mask: Mask, crop: Rect, featherPx: number): Mask {
  return feather(cropMask(mask, crop), featherPx)
}

/** Mask sent to the API: alpha 0 (transparent) where the edit goes, 255 elsewhere. RGBA, same size as the crop. */
export function apiMaskRgba(sel: Mask): Uint8Array {
  const out = new Uint8Array(sel.w * sel.h * 4)
  for (let i = 0; i < sel.data.length; i++) {
    const o = i * 4
    out[o] = out[o + 1] = out[o + 2] = 0
    out[o + 3] = sel.data[i] >= 64 ? 0 : 255
  }
  return out
}

/**
 * Patch layer: the result's pixels with the feathered selection as alpha.
 * Where alpha is 0 the base image underneath is untouched, byte for byte.
 */
export function buildPatch(result: Uint8Array, alpha: Mask): Uint8Array {
  const out = new Uint8Array(result.length)
  for (let i = 0; i < alpha.data.length; i++) {
    const o = i * 4
    out[o] = result[o]
    out[o + 1] = result[o + 1]
    out[o + 2] = result[o + 2]
    out[o + 3] = Math.round((alpha.data[i] * result[o + 3]) / 255)
  }
  return out
}

/** Source-over of a patch onto an opaque-or-not RGBA base, same size. Pure reference of what flattening does. */
export function compositeOver(base: Uint8Array, patch: Uint8Array): Uint8Array {
  const out = base.slice()
  for (let o = 0; o < out.length; o += 4) {
    const a = patch[o + 3]
    if (a === 0) continue
    if (a === 255) {
      out[o] = patch[o]; out[o + 1] = patch[o + 1]; out[o + 2] = patch[o + 2]; out[o + 3] = 255
      continue
    }
    const t = a / 255
    out[o] = Math.round(base[o] * (1 - t) + patch[o] * t)
    out[o + 1] = Math.round(base[o + 1] * (1 - t) + patch[o + 1] * t)
    out[o + 2] = Math.round(base[o + 2] * (1 - t) + patch[o + 2] * t)
    out[o + 3] = Math.max(base[o + 3], a)
  }
  return out
}

/**
 * Colour-match the result to the original using the untouched context ring (pixels outside the selection).
 * A mean and spread correction per channel, limited so it can never wildly recolour the result.
 */
export function colorMatch(orig: Uint8Array, result: Uint8Array, alpha: Mask, opts: { maxShift?: number } = {}): { data: Uint8Array; applied: boolean; shift: number[] } {
  const maxShift = opts.maxShift ?? 40
  const n = alpha.data.length
  const mo = [0, 0, 0], mr = [0, 0, 0]
  let count = 0
  for (let i = 0; i < n; i++) {
    if (alpha.data[i] > 8 || orig[i * 4 + 3] < 255) continue
    for (let c = 0; c < 3; c++) { mo[c] += orig[i * 4 + c]; mr[c] += result[i * 4 + c] }
    count++
  }
  if (count < Math.max(64, n * 0.01)) return { data: result, applied: false, shift: [0, 0, 0] }
  for (let c = 0; c < 3; c++) { mo[c] /= count; mr[c] /= count }
  const so = [0, 0, 0], sr = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    if (alpha.data[i] > 8 || orig[i * 4 + 3] < 255) continue
    for (let c = 0; c < 3; c++) {
      so[c] += (orig[i * 4 + c] - mo[c]) ** 2
      sr[c] += (result[i * 4 + c] - mr[c]) ** 2
    }
  }
  const out = result.slice()
  const shift = [0, 0, 0]
  const gain = [1, 1, 1]
  for (let c = 0; c < 3; c++) {
    shift[c] = Math.max(-maxShift, Math.min(maxShift, mo[c] - mr[c]))
    const g = Math.sqrt(so[c] / count) / Math.max(1e-6, Math.sqrt(sr[c] / count))
    gain[c] = Number.isFinite(g) ? Math.max(0.85, Math.min(1.15, g)) : 1
  }
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const v = (result[i * 4 + c] - mr[c]) * gain[c] + mr[c] + shift[c]
      out[i * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
    }
  }
  return { data: out, applied: true, shift }
}
