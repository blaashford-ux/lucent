/**
 * Exact nearest known pixel for every pixel (Euclidean), using two passes of the Felzenszwalb lower envelope.
 * Returns, per pixel, the index of the nearest known pixel, or -1 when nothing is known.
 */
export function nearestKnown(known: Uint8Array, w: number, h: number): Int32Array {
  const n = w * h
  const INF = 1e12
  const out = new Int32Array(n).fill(-1)
  // pass 1: per column, nearest known row and its squared distance
  const colDist = new Float64Array(n).fill(INF)
  const colRow = new Int32Array(n).fill(-1)
  for (let x = 0; x < w; x++) {
    let last = -1
    for (let y = 0; y < h; y++) {
      if (known[y * w + x]) last = y
      if (last >= 0) { colRow[y * w + x] = last; colDist[y * w + x] = (y - last) ** 2 }
    }
    last = -1
    for (let y = h - 1; y >= 0; y--) {
      if (known[y * w + x]) last = y
      if (last >= 0 && (last - y) ** 2 < colDist[y * w + x]) { colRow[y * w + x] = last; colDist[y * w + x] = (last - y) ** 2 }
    }
  }
  // pass 2: per row, lower envelope of parabolas f(x') = colDist[x'] + (x - x')^2
  const v = new Int32Array(w)
  const z = new Float64Array(w + 1)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let k = -1
    for (let q = 0; q < w; q++) {
      if (colDist[row + q] >= INF) continue
      if (k < 0) { k = 0; v[0] = q; z[0] = -INF; z[1] = INF; continue }
      let s: number
      for (;;) {
        const p = v[k]
        s = (colDist[row + q] + q * q - (colDist[row + p] + p * p)) / (2 * q - 2 * p)
        if (s <= z[k] && k > 0) k--
        else break
      }
      if (s <= z[k] && k === 0) { v[0] = q; z[0] = -INF; z[1] = INF; continue }
      k++
      v[k] = q
      z[k] = s
      z[k + 1] = INF
    }
    if (k < 0) continue
    k = 0
    for (let q = 0; q < w; q++) {
      while (z[k + 1] < q) k++
      const p = v[k]
      out[row + q] = colRow[row + p] * w + p
    }
  }
  return out
}

/** Fill transparent pixels from the nearest opaque one, so resampling never smears transparency into colour. */
export function fillNearest(rgba: Uint8Array, w: number, h: number): { data: Uint8Array; unknown: Uint8Array } {
  const n = w * h
  const out = rgba.slice()
  const unknown = new Uint8Array(n)
  const known = new Uint8Array(n)
  let count = 0
  for (let i = 0; i < n; i++) { if (rgba[i * 4 + 3] === 0) { unknown[i] = 255; count++ } else known[i] = 1 }
  if (count > 0 && count < n) {
    const src = nearestKnown(known, w, h)
    for (let i = 0; i < n; i++) {
      if (!unknown[i] || src[i] < 0) continue
      const s = src[i] * 4
      out[i * 4] = rgba[s]; out[i * 4 + 1] = rgba[s + 1]; out[i * 4 + 2] = rgba[s + 2]
    }
  }
  for (let i = 0; i < n; i++) out[i * 4 + 3] = 255
  return { data: out, unknown }
}
