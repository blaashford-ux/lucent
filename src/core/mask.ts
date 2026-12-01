/**
 * Selection masks: one byte per pixel, 0 = not selected, 255 = fully selected.
 * Pure typed-array code with no DOM, so it runs in the renderer, in main and in tests.
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Mask {
  w: number
  h: number
  data: Uint8Array
}

export const createMask = (w: number, h: number): Mask => ({ w, h, data: new Uint8Array(w * h) })
export const cloneMask = (m: Mask): Mask => ({ w: m.w, h: m.h, data: m.data.slice() })

export function isEmpty(m: Mask): boolean {
  const d = m.data
  for (let i = 0; i < d.length; i++) if (d[i]) return false
  return true
}

/** Bounding box of every pixel above `threshold`, or null when empty. */
export function bounds(m: Mask, threshold = 0): Rect | null {
  let x0 = m.w, y0 = m.h, x1 = -1, y1 = -1
  const { w, h, data } = m
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      if (data[row + x] > threshold) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

export type Combine = 'replace' | 'add' | 'subtract'

/** Merge `src` (same size) into `dst` using the combine mode, only inside `rect`. */
export function combineInto(dst: Mask, src: Mask, mode: Combine, rect?: Rect): void {
  const r = clipRect(rect ?? { x: 0, y: 0, w: dst.w, h: dst.h }, dst.w, dst.h)
  for (let y = r.y; y < r.y + r.h; y++) {
    const row = y * dst.w
    for (let x = r.x; x < r.x + r.w; x++) {
      const i = row + x
      const s = src.data[i]
      if (mode === 'replace') dst.data[i] = s
      else if (mode === 'add') dst.data[i] = s > dst.data[i] ? s : dst.data[i]
      else dst.data[i] = s >= dst.data[i] ? 0 : dst.data[i] - s
    }
  }
}

export function clipRect(r: Rect, w: number, h: number): Rect {
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const x1 = Math.min(w, Math.ceil(r.x + r.w))
  const y1 = Math.min(h, Math.ceil(r.y + r.h))
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
}

export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b
  if (!b) return a
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y)
  const x1 = Math.max(a.x + a.w, b.x + b.w), y1 = Math.max(a.y + a.h, b.y + b.h)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function fillRect(m: Mask, r: Rect, value = 255): void {
  const c = clipRect(r, m.w, m.h)
  for (let y = c.y; y < c.y + c.h; y++) m.data.fill(value, y * m.w + c.x, y * m.w + c.x + c.w)
}

export function selectAll(m: Mask): void {
  m.data.fill(255)
}

export function invert(m: Mask): void {
  const d = m.data
  for (let i = 0; i < d.length; i++) d[i] = 255 - d[i]
}

/** Anti-aliased filled polygon using 4x vertical supersampling and exact horizontal coverage. */
export function fillPolygon(m: Mask, pts: { x: number; y: number }[], value = 255): Rect | null {
  if (pts.length < 3) return null
  const SS = 4
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity
  for (const p of pts) {
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
  }
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(m.h - 1, Math.ceil(maxY))
  const x0 = Math.max(0, Math.floor(minX)), x1 = Math.min(m.w - 1, Math.ceil(maxX))
  if (y1 < y0 || x1 < x0) return null
  const cov = new Float32Array(x1 - x0 + 1)
  for (let y = y0; y <= y1; y++) {
    cov.fill(0)
    for (let s = 0; s < SS; s++) {
      const sy = y + (s + 0.5) / SS
      const xs: number[] = []
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length]
        if ((a.y <= sy && b.y > sy) || (b.y <= sy && a.y > sy)) xs.push(a.x + ((sy - a.y) / (b.y - a.y)) * (b.x - a.x))
      }
      xs.sort((p, q) => p - q)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(xs[k], x0), b = Math.min(xs[k + 1], x1 + 1)
        for (let x = Math.floor(a); x < Math.ceil(b) && x <= x1; x++) {
          const l = Math.max(a, x), r = Math.min(b, x + 1)
          if (r > l) cov[x - x0] += (r - l) / SS
        }
      }
    }
    const row = y * m.w
    for (let x = x0; x <= x1; x++) {
      const v = Math.round(Math.min(1, cov[x - x0]) * value)
      if (v > m.data[row + x]) m.data[row + x] = v
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** Stamp a round brush (hard centre, 1px anti-aliased edge). Returns the touched rect. */
export function stampCircle(m: Mask, cx: number, cy: number, radius: number, mode: 'add' | 'subtract'): Rect | null {
  const r = Math.max(0.5, radius)
  const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(m.w - 1, Math.ceil(cx + r + 1))
  const y0 = Math.max(0, Math.floor(cy - r - 1)), y1 = Math.min(m.h - 1, Math.ceil(cy + r + 1))
  if (x1 < x0 || y1 < y0) return null
  for (let y = y0; y <= y1; y++) {
    const row = y * m.w
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      const cov = Math.max(0, Math.min(1, r - d + 0.5))
      if (cov <= 0) continue
      const v = Math.round(cov * 255)
      const i = row + x
      if (mode === 'add') { if (v > m.data[i]) m.data[i] = v }
      else m.data[i] = Math.max(0, m.data[i] - v)
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** Stamp circles along a segment so fast strokes leave no gaps. */
export function strokeSegment(m: Mask, x0: number, y0: number, x1: number, y1: number, radius: number, mode: 'add' | 'subtract'): Rect | null {
  const dist = Math.hypot(x1 - x0, y1 - y0)
  const step = Math.max(1, radius / 3)
  const n = Math.max(1, Math.ceil(dist / step))
  let rect: Rect | null = null
  for (let i = 0; i <= n; i++) {
    const t = i / n
    rect = unionRect(rect, stampCircle(m, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, mode))
  }
  return rect
}

/** Squared Euclidean distance transform (Felzenszwalb & Huttenlocher). `inside` marks seed pixels (distance 0). */
function edt2(inside: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e12
  const f = new Float32Array(w * h)
  for (let i = 0; i < f.length; i++) f[i] = inside[i] ? 0 : INF
  const n = Math.max(w, h)
  const v = new Int32Array(n)
  const z = new Float32Array(n + 1)
  const d = new Float32Array(n)
  const pass = (len: number, get: (i: number) => number, set: (i: number, val: number) => void) => {
    let k = 0
    v[0] = 0
    z[0] = -INF
    z[1] = INF
    for (let q = 1; q < len; q++) {
      let s: number
      for (;;) {
        const p = v[k]
        s = (get(q) + q * q - (get(p) + p * p)) / (2 * q - 2 * p)
        if (s <= z[k] && k > 0) k--
        else break
      }
      k++
      v[k] = q
      z[k] = s
      z[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++
      const p = v[k]
      d[q] = (q - p) * (q - p) + get(p)
    }
    for (let q = 0; q < len; q++) set(q, d[q])
  }
  for (let x = 0; x < w; x++) pass(h, (i) => f[i * w + x], (i, val) => { f[i * w + x] = val })
  for (let y = 0; y < h; y++) pass(w, (i) => f[y * w + i], (i, val) => { f[y * w + i] = val })
  return f
}

/** Grow (positive) or shrink (negative) the selection by n pixels, with round corners. */
export function morph(m: Mask, n: number): void {
  if (!n) return
  const grow = n > 0
  const r = Math.abs(n)
  const { w, h, data } = m
  const seed = new Uint8Array(w * h)
  // grow measures distance from selected pixels; shrink measures distance from unselected ones
  for (let i = 0; i < seed.length; i++) seed[i] = grow ? (data[i] >= 128 ? 1 : 0) : data[i] < 128 ? 1 : 0
  const dist2 = edt2(seed, w, h)
  for (let i = 0; i < data.length; i++) {
    const d = Math.sqrt(dist2[i])
    if (grow) data[i] = d <= r - 0.5 ? 255 : d >= r + 0.5 ? 0 : Math.round((r + 0.5 - d) * 255)
    else data[i] = d >= r + 0.5 ? 255 : d <= r - 0.5 ? 0 : Math.round((d - (r - 0.5)) * 255)
  }
}

/** Gaussian-like feather: three box blurs. `radius` is the distance over which the edge fades. Returns a new mask. */
export function feather(m: Mask, radius: number): Mask {
  const out = cloneMask(m)
  if (radius <= 0) return out
  const sigma = radius / 2
  // box sizes for a 3-pass approximation of a gaussian
  const wIdeal = Math.sqrt((12 * sigma * sigma) / 3 + 1)
  let wl = Math.floor(wIdeal)
  if (wl % 2 === 0) wl--
  const wu = wl + 2
  const mIdeal = (12 * sigma * sigma - 3 * wl * wl - 4 * 3 * wl - 3) / (-4 * wl - 4)
  const mm = Math.round(mIdeal)
  const sizes = [0, 1, 2].map((i) => (i < mm ? wl : wu))
  const tmp = new Float32Array(m.w * m.h)
  const a = Float32Array.from(out.data)
  for (const s of sizes) boxBlur(a, tmp, m.w, m.h, (s - 1) / 2)
  for (let i = 0; i < a.length; i++) out.data[i] = Math.max(0, Math.min(255, Math.round(a[i])))
  return out
}

function boxBlur(a: Float32Array, tmp: Float32Array, w: number, h: number, r: number) {
  if (r < 1) return
  const iarr = 1 / (r + r + 1)
  // horizontal
  for (let y = 0; y < h; y++) {
    const row = y * w
    let acc = 0
    for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * iarr
      acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)]
    }
  }
  // vertical
  for (let x = 0; x < w; x++) {
    let acc = 0
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]
    for (let y = 0; y < h; y++) {
      a[y * w + x] = acc * iarr
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]
    }
  }
}

/** Copy a rectangular region of a mask. */
export function cropMask(m: Mask, r: Rect): Mask {
  const c = clipRect(r, m.w, m.h)
  const out = createMask(c.w, c.h)
  for (let y = 0; y < c.h; y++) out.data.set(m.data.subarray((c.y + y) * m.w + c.x, (c.y + y) * m.w + c.x + c.w), y * c.w)
  return out
}

/** Flood fill selection from a seed using a colour tolerance on RGBA pixels. */
export function floodSelect(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, sx: number, sy: number, tolerance: number): Mask {
  const out = createMask(w, h)
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return out
  const si = (sy * w + sx) * 4
  const r0 = rgba[si], g0 = rgba[si + 1], b0 = rgba[si + 2], a0 = rgba[si + 3]
  const tol2 = tolerance * tolerance * 3
  const match = (p: number) => {
    const i = p * 4
    const dr = rgba[i] - r0, dg = rgba[i + 1] - g0, db = rgba[i + 2] - b0, da = rgba[i + 3] - a0
    return dr * dr + dg * dg + db * db + da * da <= tol2
  }
  const stack: number[] = [sy * w + sx]
  while (stack.length) {
    const p = stack.pop()!
    if (out.data[p] || !match(p)) continue
    const y = Math.floor(p / w)
    let l = p, r = p
    const rowStart = y * w
    while (l > rowStart && !out.data[l - 1] && match(l - 1)) l--
    while (r < rowStart + w - 1 && !out.data[r + 1] && match(r + 1)) r++
    for (let i = l; i <= r; i++) {
      out.data[i] = 255
      if (y > 0 && !out.data[i - w] && match(i - w)) stack.push(i - w)
      if (y < h - 1 && !out.data[i + w] && match(i + w)) stack.push(i + w)
    }
  }
  return out
}
