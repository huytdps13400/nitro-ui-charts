// Stacking of series that share an x position, as d3-stack's offsets (ISC License, Mike Bostock).

export type StackOffset =
  /** Positive values stack upwards from zero and negative values downwards (default for bars). */
  | 'diverging'
  /** Every value stacks on the previous series, whatever its sign (d3 `stackOffsetNone`). */
  | 'none'
  /** Each x position is scaled so the stack fills 0..1 (100% stacked). */
  | 'expand'
  /** Centered around zero, for streamgraphs (d3 `stackOffsetSilhouette`). */
  | 'silhouette'

export interface StackedSeries {
  /** Lower edge of each value. */
  y0: number[]
  /** Upper edge of each value. */
  y1: number[]
}

/**
 * Stacks `series[s][i]` (series s, x position i). Missing values (non-finite) take no space and
 * produce `NaN` edges, so lines break and bars are skipped there.
 */
export function stack(series: readonly (readonly number[])[], offset: StackOffset = 'diverging'): StackedSeries[] {
  const m = series.length
  const n = series.reduce((max, s) => Math.max(max, s.length), 0)
  const out: StackedSeries[] = series.map(() => ({ y0: new Array<number>(n).fill(Number.NaN), y1: new Array<number>(n).fill(Number.NaN) }))
  for (let i = 0; i < n; i++) {
    let positive = 0
    let negative = 0
    let total = 0
    let sum = 0
    for (let s = 0; s < m; s++) {
      const v = series[s]?.[i]
      if (v !== undefined && Number.isFinite(v)) {
        total += Math.abs(v)
        sum += v
      }
    }
    const base = offset === 'silhouette' ? -sum / 2 : 0
    let running = base
    for (let s = 0; s < m; s++) {
      const v = series[s]?.[i]
      const target = out[s]
      if (target === undefined || v === undefined || !Number.isFinite(v)) continue
      let lo: number
      let hi: number
      if (offset === 'diverging' || offset === 'expand') {
        if (v >= 0) {
          lo = positive
          hi = positive += v
        } else {
          hi = negative
          lo = negative += v
        }
        if (offset === 'expand') {
          const scale = total === 0 ? 0 : 1 / total
          // Negative values go below zero in proportion as well.
          lo *= scale
          hi *= scale
        }
        // Keep y0 at the baseline side so bars grow away from zero.
        target.y0[i] = v >= 0 ? lo : hi
        target.y1[i] = v >= 0 ? hi : lo
        continue
      }
      lo = running
      hi = running += v
      target.y0[i] = lo
      target.y1[i] = hi
    }
  }
  return out
}
