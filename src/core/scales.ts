import { logTicks, niceDomain, tickStep, ticks } from './ticks'
import { timeTicks, timeTickInterval, type TimeInterval } from './time'

/**
 * A scale maps a data value to a position from 0 to 1 along one axis of the plot, and back.
 * Positions outside 0..1 are allowed: they are drawn outside the plot and clipped.
 */
export interface ContinuousScale {
  readonly kind: 'linear' | 'log' | 'time'
  readonly domain: readonly [number, number]
  /** Maps a value to 0..1. Returns NaN for values the scale cannot place (for example 0 on a log scale). */
  normalize(value: number): number
  /** Maps a 0..1 position back to a value. */
  invert(position: number): number
  ticks(count: number): number[]
  /** The distance between ticks for `count`, used to pick a label precision. */
  tickStep(count: number): number
  /** The calendar interval of the ticks, for time scales only. */
  tickInterval?(count: number): TimeInterval
}

export interface BandScale {
  readonly kind: 'band'
  readonly domain: readonly string[]
  /** The start of the band of `category`, from 0 to 1. NaN when the category is unknown. */
  start(category: string): number
  /** The center of the band of `category`. */
  center(category: string): number
  /** The width of one band without its padding. */
  readonly bandwidth: number
  /** The distance between the starts of two adjacent bands. */
  readonly step: number
  indexOf(category: string): number
}

export type Scale = ContinuousScale | BandScale

export function linearScale(domain: readonly [number, number]): ContinuousScale {
  const [d0, d1] = domain
  const span = d1 - d0
  return {
    kind: 'linear',
    domain,
    normalize: (value) => (span === 0 ? 0.5 : (value - d0) / span),
    invert: (position) => d0 + position * span,
    ticks: (count) => ticks(d0, d1, count),
    tickStep: (count) => tickStep(d0, d1, count),
  }
}

export function logScale(domain: readonly [number, number], base = 10): ContinuousScale {
  const [d0, d1] = domain
  const l0 = Math.log(d0)
  const l1 = Math.log(d1)
  const span = l1 - l0
  return {
    kind: 'log',
    domain,
    normalize: (value) => (value > 0 ? (span === 0 ? 0.5 : (Math.log(value) - l0) / span) : Number.NaN),
    invert: (position) => Math.exp(l0 + position * span),
    ticks: (count) => logTicks(d0, d1, count, base),
    tickStep: (count) => {
      const values = logTicks(d0, d1, count, base)
      return values.length > 1 ? Math.abs((values[0] ?? 0) - (values[1] ?? 0)) : Math.abs(d1 - d0)
    },
  }
}

export function timeScale(domain: readonly [number, number]): ContinuousScale {
  const linear = linearScale(domain)
  return {
    ...linear,
    kind: 'time',
    ticks: (count) => timeTicks(domain[0], domain[1], count),
    tickInterval: (count) => timeTickInterval(domain[0], domain[1], count),
  }
}

export interface BandOptions {
  /** Space between bands, as a fraction of the step, from 0 to 1. */
  paddingInner?: number
  /** Space before the first and after the last band, as a fraction of the step. */
  paddingOuter?: number
}

export function bandScale(domain: readonly string[], options: BandOptions = {}): BandScale {
  const paddingInner = clamp(options.paddingInner ?? 0.2, 0, 1)
  const paddingOuter = Math.max(0, options.paddingOuter ?? paddingInner / 2)
  const n = domain.length
  const index = new Map<string, number>()
  domain.forEach((category, i) => {
    if (!index.has(category)) index.set(category, i)
  })
  const step = n === 0 ? 1 : 1 / Math.max(1, n - paddingInner + paddingOuter * 2)
  const bandwidth = step * (1 - paddingInner)
  const offset = step * paddingOuter
  const start = (category: string) => {
    const i = index.get(category)
    return i === undefined ? Number.NaN : offset + i * step
  }
  return {
    kind: 'band',
    domain,
    bandwidth,
    step,
    start,
    center: (category) => start(category) + bandwidth / 2,
    indexOf: (category) => index.get(category) ?? -1,
  }
}

export interface ContinuousDomainOptions {
  /** Include zero in the domain. Bars and areas default to `true`. */
  zero?: boolean
  /** Extend the domain to round tick values. */
  nice?: boolean | number
  /** Fixed bounds. Either bound can be left out to compute it from the data. */
  min?: number
  max?: number
  /** Extra space added on both ends, as a fraction of the span (applied before `nice`). */
  padding?: number
}

/**
 * Computes a domain from data bounds. Handles empty data, a single value, and non-finite input, so
 * the scale always gets a finite, non-empty domain.
 */
export function continuousDomain(
  lo: number,
  hi: number,
  options: ContinuousDomainOptions,
  tickCount: number,
  kind: 'linear' | 'log' | 'time' = 'linear',
): [number, number] {
  let min = options.min ?? lo
  let max = options.max ?? hi
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = Number.isFinite(min) ? min : Number.isFinite(max) ? max : 0
    max = Number.isFinite(max) ? max : min
  }
  if (min > max) [min, max] = [max, min]
  if (kind === 'log') {
    if (!(min > 0)) min = max > 0 ? Math.min(max / 10, 1) : 1
    if (!(max > 0) || max <= min) max = min * 10
    if (options.nice !== false) {
      if (options.min === undefined) min = Math.pow(10, Math.floor(Math.log10(min)))
      if (options.max === undefined) max = Math.pow(10, Math.ceil(Math.log10(max)))
    }
    return [min, max]
  }
  if (options.zero === true && kind !== 'time') {
    if (options.min === undefined && min > 0) min = 0
    if (options.max === undefined && max < 0) max = 0
  }
  if (min === max) {
    if (kind === 'time') {
      min -= 12 * 3600 * 1000
      max += 12 * 3600 * 1000
    } else if (min === 0) {
      max = 1
    } else {
      const delta = Math.abs(min) * 0.1
      if (options.min === undefined) min -= delta
      if (options.max === undefined) max += delta
      if (min === max) max = min + 1
    }
  }
  const padding = options.padding ?? 0
  if (padding > 0) {
    const span = max - min
    if (options.min === undefined && !(options.zero === true && min === 0)) min -= span * padding
    if (options.max === undefined && !(options.zero === true && max === 0)) max += span * padding
  }
  const nice = options.nice ?? kind !== 'time'
  if (nice !== false && kind !== 'time') {
    const fit = (count: number) => {
      const [n0, n1] = niceDomain(min, max, count)
      return [options.min === undefined ? n0 : min, options.max === undefined ? n1 : max] as [number, number]
    }
    if (typeof nice === 'number') return fit(nice)
    // With few ticks a coarse step can double the domain (data within ±53 rounds out to ±100).
    // Try finer steps and keep the first domain the data fills well.
    const span = max - min
    let best = fit(tickCount)
    for (const factor of [1, 1.5, 2]) {
      const candidate = fit(tickCount * factor)
      if (span / (candidate[1] - candidate[0]) >= 0.7) return candidate
      if (candidate[1] - candidate[0] < best[1] - best[0]) best = candidate
    }
    return best
  }
  return [min, max]
}

function clamp(value: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, value))
}
