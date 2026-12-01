/**
 * Estimate the integer translation between an original and a model result, so the restore brush
 * paints back pixels that line up. Models sometimes shift an image by a few pixels.
 */

export interface Gray {
  w: number
  h: number
  data: Float32Array
}

/** Luma from RGBA, box-downscaled by an integer factor. */
export function toGray(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, factor = 1): Gray {
  const gw = Math.floor(w / factor), gh = Math.floor(h / factor)
  const data = new Float32Array(gw * gh)
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let acc = 0
      for (let j = 0; j < factor; j++) {
        for (let i = 0; i < factor; i++) {
          const o = ((y * factor + j) * w + x * factor + i) * 4
          acc += 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]
        }
      }
      data[y * gw + x] = acc / (factor * factor)
    }
  }
  return normalise({ w: gw, h: gh, data })
}

/** Zero mean, unit spread: a brightness or contrast change by the model must not hide a shift. */
function normalise(g: Gray): Gray {
  let mean = 0
  for (let i = 0; i < g.data.length; i++) mean += g.data[i]
  mean /= g.data.length || 1
  let v = 0
  for (let i = 0; i < g.data.length; i++) v += (g.data[i] - mean) ** 2
  const sd = Math.sqrt(v / (g.data.length || 1)) || 1
  for (let i = 0; i < g.data.length; i++) g.data[i] = ((g.data[i] - mean) / sd) * 50
  return g
}

/** Mean absolute difference of `a` and `b` shifted by (dx, dy), over their overlap, sampled on a grid. */
function cost(a: Gray, b: Gray, dx: number, dy: number, stride: number): number {
  let acc = 0, n = 0
  const x0 = Math.max(0, -dx), x1 = Math.min(a.w, b.w - dx)
  const y0 = Math.max(0, -dy), y1 = Math.min(a.h, b.h - dy)
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      acc += Math.abs(a.data[y * a.w + x] - b.data[(y + dy) * b.w + x + dx])
      n++
    }
  }
  return n < 16 ? Infinity : acc / n
}

/**
 * Shift (dx, dy) such that result(x + dx, y + dy) best matches original(x, y). Coarse search at a reduced size,
 * then a fine search at full resolution. Returns zero when the best match is not clearly better than no shift.
 */
export function estimateShift(orig: { rgba: Uint8Array | Uint8ClampedArray; w: number; h: number }, res: { rgba: Uint8Array | Uint8ClampedArray; w: number; h: number }, maxShift = 24): { dx: number; dy: number; score: number } {
  const factor = Math.max(1, Math.floor(Math.min(orig.w, orig.h) / 160))
  const a = toGray(orig.rgba, orig.w, orig.h, factor), b = toGray(res.rgba, res.w, res.h, factor)
  const range = Math.max(1, Math.ceil(maxShift / factor))
  let best = { dx: 0, dy: 0, c: cost(a, b, 0, 0, 1) }
  const zero = best.c
  for (let dy = -range; dy <= range; dy++) for (let dx = -range; dx <= range; dx++) {
    const c = cost(a, b, dx, dy, 1)
    if (c < best.c) best = { dx, dy, c }
  }
  let cx = best.dx * factor, cy = best.dy * factor
  const fa = toGray(orig.rgba, orig.w, orig.h, 1), fb = toGray(res.rgba, res.w, res.h, 1)
  const stride = Math.max(1, Math.floor(Math.min(orig.w, orig.h) / 300))
  let fine = { dx: cx, dy: cy, c: cost(fa, fb, cx, cy, stride) }
  for (let dy = cy - factor; dy <= cy + factor; dy++) for (let dx = cx - factor; dx <= cx + factor; dx++) {
    if (Math.abs(dx) > maxShift || Math.abs(dy) > maxShift) continue
    const c = cost(fa, fb, dx, dy, stride)
    if (c < fine.c) fine = { dx, dy, c }
  }
  const zeroFine = cost(fa, fb, 0, 0, stride)
  // only trust a shift that is clearly better than none
  if (fine.c > zeroFine * 0.8 || zero === Infinity) return { dx: 0, dy: 0, score: zeroFine }
  return { dx: fine.dx, dy: fine.dy, score: fine.c }
}
