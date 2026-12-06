// Tick generation for continuous scales.
//
// `ticks`, `tickIncrement` and `tickStep` follow d3-array 3.x (ISC License, Copyright 2010-2023
// Mike Bostock) so the ticks match what web developers already know from D3, Recharts and Victory.
// Ticks are multiples of 1, 2 or 5 times a power of ten and are computed with integer arithmetic,
// so values such as 0.30000000000000004 never appear.

const e10 = Math.sqrt(50)
const e5 = Math.sqrt(10)
const e2 = Math.sqrt(2)

type TickSpec = [i1: number, i2: number, inc: number]

function tickSpec(start: number, stop: number, count: number): TickSpec {
  const step = (stop - start) / Math.max(0, count)
  const power = Math.floor(Math.log10(step))
  const error = step / Math.pow(10, power)
  const factor = error >= e10 ? 10 : error >= e5 ? 5 : error >= e2 ? 2 : 1
  let i1: number
  let i2: number
  let inc: number
  if (power < 0) {
    inc = Math.pow(10, -power) / factor
    i1 = Math.round(start * inc)
    i2 = Math.round(stop * inc)
    if (i1 / inc < start) ++i1
    if (i2 / inc > stop) --i2
    inc = -inc
  } else {
    inc = Math.pow(10, power) * factor
    i1 = Math.round(start / inc)
    i2 = Math.round(stop / inc)
    if (i1 * inc < start) ++i1
    if (i2 * inc > stop) --i2
  }
  if (i2 < i1 && 0.5 <= count && count < 2) return tickSpec(start, stop, count * 2)
  return [i1, i2, inc]
}

/** About `count` round values between `start` and `stop`, both included when they are round. */
export function ticks(start: number, stop: number, count: number): number[] {
  if (!(count > 0) || !Number.isFinite(start) || !Number.isFinite(stop)) return []
  if (start === stop) return [start]
  const reverse = stop < start
  const [i1, i2, inc] = reverse ? tickSpec(stop, start, count) : tickSpec(start, stop, count)
  if (!(i2 >= i1)) return []
  const n = i2 - i1 + 1
  const result = new Array<number>(n)
  if (reverse) {
    if (inc < 0) for (let i = 0; i < n; ++i) result[i] = (i2 - i) / -inc
    else for (let i = 0; i < n; ++i) result[i] = (i2 - i) * inc
  } else {
    if (inc < 0) for (let i = 0; i < n; ++i) result[i] = (i1 + i) / -inc
    else for (let i = 0; i < n; ++i) result[i] = (i1 + i) * inc
  }
  return result
}

/**
 * The tick increment: a positive power-of-ten multiple, or the negative inverse of one when the
 * step is below 1 (so that `-10` means a step of 0.1). Callers that need the step use `tickStep`.
 */
export function tickIncrement(start: number, stop: number, count: number): number {
  return tickSpec(start, stop, count)[2]
}

/** The distance between two adjacent ticks of `ticks(start, stop, count)`. */
export function tickStep(start: number, stop: number, count: number): number {
  const reverse = stop < start
  const inc = reverse ? tickIncrement(stop, start, count) : tickIncrement(start, stop, count)
  return (reverse ? -1 : 1) * (inc < 0 ? 1 / -inc : inc)
}

/**
 * Extends `[start, stop]` outwards to round values, as d3's `linear.nice(count)` does. Returns the
 * domain unchanged when it is empty or not finite.
 */
export function niceDomain(start: number, stop: number, count: number): [number, number] {
  if (!Number.isFinite(start) || !Number.isFinite(stop) || start === stop) return [start, stop]
  const reversed = stop < start
  let lo = reversed ? stop : start
  let hi = reversed ? start : stop
  let previous: number | undefined
  for (let iteration = 0; iteration < 10; iteration++) {
    const step = tickIncrement(lo, hi, count)
    if (step === previous) break
    if (step > 0) {
      lo = Math.floor(lo / step) * step
      hi = Math.ceil(hi / step) * step
    } else if (step < 0) {
      lo = Math.ceil(lo * step) / step
      hi = Math.floor(hi * step) / step
    } else {
      break
    }
    previous = step
  }
  return reversed ? [hi, lo] : [lo, hi]
}

/** Digits after the decimal point that tell ticks `step` apart (d3-format `precisionFixed`). */
export function precisionForStep(step: number): number {
  const magnitude = Math.abs(step)
  if (!(magnitude > 0) || !Number.isFinite(magnitude)) return 0
  return Math.max(0, -Math.floor(Math.log10(magnitude) + 1e-12))
}

/** Ticks of a logarithmic scale: powers of the base, with intermediate multiples when few. */
export function logTicks(start: number, stop: number, count: number, base = 10): number[] {
  if (!(start > 0) || !(stop > 0)) return []
  const reverse = stop < start
  const lo = reverse ? stop : start
  const hi = reverse ? start : stop
  const log = (value: number) => Math.log(value) / Math.log(base)
  let i = Math.floor(log(lo))
  const j = Math.ceil(log(hi))
  const result: number[] = []
  if (j - i < count) {
    // Few decades: include 1..base-1 multiples, like d3's log.ticks for base 10.
    for (; i <= j; ++i) {
      for (let k = 1; k < base; ++k) {
        const t = i < 0 ? k / Math.pow(base, -i) : k * Math.pow(base, i)
        if (t < lo) continue
        if (t > hi) break
        result.push(t)
      }
    }
    if (result.length * 2 < count) {
      return ticks(lo, hi, count).filter((t) => t > 0)
    }
  } else {
    const powers = ticks(i, j, Math.min(j - i, count))
    for (const p of powers) {
      const t = Math.pow(base, p)
      if (t >= lo && t <= hi) result.push(t)
    }
  }
  return reverse ? result.reverse() : result
}
