// Downsampling of large series to the pixels that exist. Both functions return indices into the
// input, in increasing order, so callers keep the original data for tooltips and selection.

/**
 * Min–max per pixel column (the M4 method of Jugel et al., VLDB 2014): for each column keep the
 * first, last, minimum and maximum point. A polyline through these points is drawn identically to
 * the polyline through all points at that width, so no peak or dip ever disappears.
 * `xs` must be sorted ascending and normalized to 0..1; `columns` is the plot width in pixels.
 */
export function decimateMinMax(xs: ArrayLike<number>, ys: ArrayLike<number>, columns: number, at?: ArrayLike<number>): number[] {
  // `at` maps a position in `xs` to its index in `ys` (data sorted by an index array).
  const n = at === undefined ? Math.min(xs.length, ys.length) : Math.min(xs.length, at.length)
  const buckets = Math.max(1, Math.floor(columns))
  // Only the columns the data spans count: `xs` can be a slice of the domain. Missing x values
  // (NaN, sorted last or first) are skipped when finding its ends.
  let lo = 0
  let hi = n - 1
  while (lo < n && !Number.isFinite(xs[lo] as number)) lo++
  while (hi > lo && !Number.isFinite(xs[hi] as number)) hi--
  const spanned = lo >= n ? 0 : Math.min(buckets, Math.floor(((xs[hi] as number) - (xs[lo] as number)) * buckets) + 2)
  if (!(n > spanned * 4)) return Array.from({ length: n }, (_, i) => i)
  // Allocation-free: this runs over every datum whenever the zoom level changes.
  const out: number[] = []
  let bucket = -1
  let first = -1
  let last = -1
  let min = -1
  let max = -1
  let minY = 0
  let maxY = 0
  const flush = () => {
    if (first < 0) return
    // Up to four distinct positions, in increasing order.
    let a = first
    let b = min
    let c = max
    let d = last
    let t: number
    if (b < a) {
      t = a
      a = b
      b = t
    }
    if (d < c) {
      t = c
      c = d
      d = t
    }
    if (c < a) {
      t = a
      a = c
      c = t
    }
    if (d < b) {
      t = b
      b = d
      d = t
    }
    if (c < b) {
      t = b
      b = c
      c = t
    }
    out.push(a)
    if (b !== a) out.push(b)
    if (c !== b) out.push(c)
    if (d !== c) out.push(d)
  }
  for (let i = 0; i < n; i++) {
    const x = xs[i] as number
    const y = ys[at === undefined ? i : (at[i] as number)] as number
    if (x !== x || x === Infinity || x === -Infinity) continue
    if (y !== y || y === Infinity || y === -Infinity) {
      // Keep gaps: a missing value stays a point of its own so the line still breaks there.
      flush()
      out.push(i)
      first = -1
      bucket = -1
      continue
    }
    let b = Math.floor(x * buckets)
    if (b < 0) b = 0
    else if (b >= buckets) b = buckets - 1
    if (b !== bucket) {
      flush()
      bucket = b
      first = last = min = max = i
      minY = maxY = y
      continue
    }
    last = i
    if (y < minY) {
      min = i
      minY = y
    }
    if (y > maxY) {
      max = i
      maxY = y
    }
  }
  flush()
  return out
}

/**
 * Largest-Triangle-Three-Buckets (Steinarsson 2013): keeps `threshold` points that preserve the
 * visual shape. Better than min–max for small overview charts and sparklines, where a smooth
 * summary matters more than every extreme. Non-finite points are dropped.
 */
export function decimateLTTB(xs: ArrayLike<number>, ys: ArrayLike<number>, threshold: number): number[] {
  const finite: number[] = []
  const n = Math.min(xs.length, ys.length)
  for (let i = 0; i < n; i++) if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) finite.push(i)
  const m = finite.length
  if (threshold >= m || threshold < 3) return finite
  const out: number[] = [finite[0] as number]
  const every = (m - 2) / (threshold - 2)
  let a = 0
  for (let i = 0; i < threshold - 2; i++) {
    // Average of the next bucket.
    let avgX = 0
    let avgY = 0
    const avgStart = Math.floor((i + 1) * every) + 1
    const avgEnd = Math.min(Math.floor((i + 2) * every) + 1, m)
    const avgLength = avgEnd - avgStart
    for (let j = avgStart; j < avgEnd; j++) {
      const k = finite[j] as number
      avgX += xs[k] as number
      avgY += ys[k] as number
    }
    avgX /= Math.max(1, avgLength)
    avgY /= Math.max(1, avgLength)
    // Point in this bucket with the largest triangle against the previous pick and the average.
    const rangeStart = Math.floor(i * every) + 1
    const rangeEnd = Math.floor((i + 1) * every) + 1
    const ka = finite[a] as number
    const ax = xs[ka] as number
    const ay = ys[ka] as number
    let maxArea = -1
    let next = rangeStart
    for (let j = rangeStart; j < rangeEnd; j++) {
      const k = finite[j] as number
      const area = Math.abs((ax - avgX) * ((ys[k] as number) - ay) - (ax - (xs[k] as number)) * (avgY - ay))
      if (area > maxArea) {
        maxArea = area
        next = j
      }
    }
    out.push(finite[next] as number)
    a = next
  }
  out.push(finite[m - 1] as number)
  return out
}
