/** Legal-size rules for GPT-Image and the fitting logic. Pure, no I/O. */

export interface SizeLimits {
  multiple: number
  maxEdge: number
  minPixels: number
  maxPixels: number
  maxRatio: number
}

export const DEFAULT_LIMITS: SizeLimits = {
  multiple: 16,
  maxEdge: 3840,
  minPixels: 655_360,
  maxPixels: 8_294_400,
  maxRatio: 3
}

export interface Size {
  w: number
  h: number
}

export type FitMode = 'exact' | 'crop' | 'scale'

export interface SizeFit {
  /** Size to ask the API for. */
  request: Size
  /** Size the user wants as the final image. */
  target: Size
  /** exact: use as is. crop: trim edges. scale: resample to target. */
  mode: FitMode
  /** Target is beyond API limits: request is a smaller base that must be extended or upscaled. */
  beyondLimits: boolean
  /** Rows/columns trimmed when mode is crop. */
  trim: Size
}

const ceilTo = (v: number, m: number) => Math.ceil(v / m) * m
const floorTo = (v: number, m: number) => Math.max(m, Math.floor(v / m) * m)

export function isLegalSize(w: number, h: number, l: SizeLimits = DEFAULT_LIMITS): boolean {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) return false
  if (w % l.multiple || h % l.multiple) return false
  if (Math.max(w, h) > l.maxEdge) return false
  const px = w * h
  if (px < l.minPixels || px > l.maxPixels) return false
  return Math.max(w, h) / Math.min(w, h) <= l.maxRatio + 1e-9
}

/** Why a size is not legal, in plain words. Empty string when legal. */
export function explainIllegal(w: number, h: number, l: SizeLimits = DEFAULT_LIMITS): string {
  if (isLegalSize(w, h, l)) return ''
  if (w % l.multiple || h % l.multiple) return `Sizes sent to the API must be multiples of ${l.multiple}.`
  if (Math.max(w, h) > l.maxEdge) return `The longest edge is limited to ${l.maxEdge}px.`
  if (w * h < l.minPixels) return `Too small: needs at least ${l.minPixels.toLocaleString()} pixels.`
  if (w * h > l.maxPixels) return `Too large: at most ${l.maxPixels.toLocaleString()} pixels.`
  return `Aspect ratio must be between 1:${l.maxRatio} and ${l.maxRatio}:1.`
}

/** Largest legal size at or below the given one, keeping the ratio. */
function shrinkToLegal(w: number, h: number, l: SizeLimits): Size {
  const edge = Math.min(1, l.maxEdge / Math.max(w, h))
  const px = Math.min(1, Math.sqrt(l.maxPixels / (w * h)))
  const s = Math.min(edge, px)
  let W = floorTo(w * s, l.multiple)
  let H = floorTo(h * s, l.multiple)
  while ((Math.max(W, H) > l.maxEdge || W * H > l.maxPixels) && (W > l.multiple || H > l.multiple)) {
    if (W >= H) W -= l.multiple
    else H -= l.multiple
  }
  return { w: W, h: H }
}

export function fitLegalSize(w: number, h: number, l: SizeLimits = DEFAULT_LIMITS): SizeFit {
  const target = { w: Math.round(w), h: Math.round(h) }
  if (target.w <= 0 || target.h <= 0) throw new RangeError('Width and height must be positive.')

  const tooBig =
    Math.max(target.w, target.h) > l.maxEdge || target.w * target.h > l.maxPixels
  if (tooBig) {
    // Ratio beyond limits also needs a legal base before any extension.
    const base = shrinkToLegal(target.w, target.h, l)
    const fixed = fixRatio(base.w, base.h, l)
    return { request: fixed, target, mode: 'scale', beyondLimits: true, trim: { w: 0, h: 0 } }
  }

  let W = ceilTo(target.w, l.multiple)
  let H = ceilTo(target.h, l.multiple)
  ;({ w: W, h: H } = fixRatio(W, H, l))
  let scaledUp = false
  let guard = 0
  while (W * H < l.minPixels && guard++ < 64) {
    const s = Math.sqrt(l.minPixels / (W * H))
    W = ceilTo(W * s, l.multiple)
    H = ceilTo(H * s, l.multiple)
    ;({ w: W, h: H } = fixRatio(W, H, l))
    scaledUp = true
  }
  const exact = W === target.w && H === target.h
  const mode: FitMode = exact ? 'exact' : scaledUp ? 'scale' : 'crop'
  const trim = mode === 'crop' ? { w: W - target.w, h: H - target.h } : { w: 0, h: 0 }
  return { request: { w: W, h: H }, target, mode, beyondLimits: false, trim }
}

function fixRatio(w: number, h: number, l: SizeLimits): Size {
  if (w / h > l.maxRatio) h = ceilTo(w / l.maxRatio, l.multiple)
  else if (h / w > l.maxRatio) w = ceilTo(h / l.maxRatio, l.multiple)
  return { w, h }
}

/** Nearest legal size to the given one (for field hints). */
export function nearestLegalSize(w: number, h: number, l: SizeLimits = DEFAULT_LIMITS): Size {
  const f = fitLegalSize(w, h, l)
  return f.request
}

export function inchesToPixels(inches: number, dpi: number): number {
  return Math.round(inches * dpi)
}

export function pixelsToInches(px: number, dpi: number): number {
  return Math.round((px / dpi) * 1000) / 1000
}
