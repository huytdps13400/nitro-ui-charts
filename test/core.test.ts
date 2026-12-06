/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import { ticks, niceDomain, logTicks, precisionForStep } from '../src/core/ticks'
import { continuousDomain, bandScale } from '../src/core/scales'
import { timeTicks, timeTickInterval, timeTickFormatter } from '../src/core/time'
import { formatNumber, tickFormatter } from '../src/core/format'
import { appendCurve, definedRuns } from '../src/core/curves'
import { PathBuilder, pathSignature, arcTo } from '../src/core/path'
import { stack } from '../src/core/stack'
import { decimateMinMax, decimateLTTB } from '../src/core/decimate'

describe('ticks (d3-array parity)', () => {
  test('matches d3.ticks', () => {
    expect(ticks(0, 1, 10)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1])
    expect(ticks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10])
    expect(ticks(-0.5, 0.5, 4)).toEqual([-0.4, -0.2, 0, 0.2, 0.4])
    expect(ticks(1, 0, 5)).toEqual([1, 0.8, 0.6, 0.4, 0.2, 0])
    expect(ticks(0.1, 0.3, 4)).toEqual([0.1, 0.15, 0.2, 0.25, 0.3])
  })
  test('nice domain', () => {
    expect(niceDomain(0.12, 9.87, 5)).toEqual([0, 10])
    expect(niceDomain(-3.2, 47, 5)).toEqual([-10, 50])
  })
  test('log ticks', () => {
    expect(logTicks(1, 1000, 3)).toEqual([1, 10, 100, 1000])
    expect(logTicks(1, 1000, 5)).toContain(20)
    expect(logTicks(1, 10, 10).slice(0, 3)).toEqual([1, 2, 3])
  })
  test('precision', () => {
    expect(precisionForStep(0.1)).toBe(1)
    expect(precisionForStep(0.25)).toBe(1)
    expect(precisionForStep(5)).toBe(0)
  })
})

describe('domains', () => {
  test('empty and single values stay finite', () => {
    expect(continuousDomain(Infinity, -Infinity, {}, 5)).toEqual([0, 1])
    const [a, b] = continuousDomain(5, 5, {}, 5)
    expect(a).toBeLessThan(5)
    expect(b).toBeGreaterThan(5)
    expect(continuousDomain(-5, 0, { zero: true }, 5)).toEqual([-5, 0])
  })
  test('padding with few ticks does not double the domain', () => {
    // A 180 pt chart asks for under 3 ticks; ±53 must not round out to ±100.
    const [a, b] = continuousDomain(-47.61, 48.93, { padding: 0.05 }, 2.77)
    expect(b - a).toBeLessThanOrEqual(120)
    expect(a).toBeLessThanOrEqual(-47.61)
    expect(b).toBeGreaterThanOrEqual(48.93)
  })
  test('log domains never include zero', () => {
    const [a] = continuousDomain(0, 500, {}, 5, 'log')
    expect(a).toBeGreaterThan(0)
  })
  test('band scale', () => {
    const s = bandScale(['a', 'b', 'c'], { paddingInner: 0 })
    expect(s.center('b')).toBeCloseTo(0.5)
    expect(Number.isNaN(s.center('z'))).toBe(true)
  })
})

describe('time', () => {
  test('daily ticks align to midnight', () => {
    const start = new Date(2026, 0, 1, 5).getTime()
    const end = new Date(2026, 0, 10, 20).getTime()
    const t = timeTicks(start, end, 5)
    expect(t.length).toBeGreaterThan(2)
    for (const v of t) expect(new Date(v).getHours()).toBe(0)
    expect(timeTickInterval(start, end, 5).unit).toBe('day')
  })
  test('month labels put the year at year boundaries', () => {
    const t = [new Date(2025, 10, 1).getTime(), new Date(2025, 11, 1).getTime(), new Date(2026, 0, 1).getTime()]
    const f = timeTickFormatter({ unit: 'month', step: 1 })
    expect(t.map((v, i) => f(v, i, t))).toEqual(['Nov 2025', 'Dec', '2026'])
  })
})

describe('format', () => {
  test('numbers', () => {
    expect(formatNumber(1234567.891, { precision: 2 })).toBe('1,234,567.89')
    expect(formatNumber(-0.0001, { precision: 2 })).toBe('0.00')
    expect(formatNumber(-12, {})).toBe('−12')
    expect(formatNumber(15300, { compact: true })).toBe('15K')
    expect(formatNumber(1_250_000, { compact: true })).toBe('1.3M')
    expect(formatNumber(999_999, { compact: true })).toBe('1M')
  })
  test('tick formatter keeps one precision', () => {
    const f = tickFormatter(0.5, 3)
    expect([0, 0.5, 1].map(f)).toEqual(['0.0', '0.5', '1.0'])
    const g = tickFormatter(20000, 100000)
    expect([0, 20000, 100000].map(g)).toEqual(['0', '20K', '100K'])
  })
})

function count(xs: number[], ys: number[], type: Parameters<typeof appendCurve>[3]) {
  const p = new PathBuilder()
  appendCurve(p, xs, ys, type)
  return p
}

describe('curves', () => {
  const xs = [0, 0.25, 0.5, 0.75, 1]
  const ys = [0, 1, 0.2, 0.8, 0.5]
  test('structure depends only on point count', () => {
    for (const type of ['linear', 'monotone', 'natural', 'step', 'stepBefore', 'stepAfter', 'catmullRom'] as const) {
      const a = count(xs, ys, type)
      const b = count(xs, [1, 0, 1, 0, 1], type)
      expect(pathSignature(a.data)).toBe(pathSignature(b.data))
    }
  })
  test('monotone never overshoots (Steffen)', () => {
    const p = count([0, 1, 2, 3], [0, 10, 10, 0], 'monotone')
    // Control points must stay within [0, 10].
    for (let i = 0; i < p.data.length; ) {
      const cmd = p.data[i] as number
      const size = cmd === 2 ? 7 : cmd === 3 ? 1 : 3
      for (let k = 2; k < size; k += 2) {
        const y = p.data[i + k] as number
        expect(y).toBeGreaterThanOrEqual(-1e-9)
        expect(y).toBeLessThanOrEqual(10 + 1e-9)
      }
      i += size
    }
  })
  test('gaps split runs', () => {
    expect(definedRuns([0, 1, 2, 3], [1, Number.NaN, 2, 3])).toEqual([[0], [2, 3]])
    expect(definedRuns([0, 1, 2, 3], [1, Number.NaN, 2, 3], true)).toEqual([[0, 2, 3]])
  })
  test('arcs keep four segments at any sweep', () => {
    const a = new PathBuilder()
    arcTo(a, 0.5, 0.5, 0.5, 0, 0.1, false)
    const b = new PathBuilder()
    arcTo(b, 0.5, 0.5, 0.5, 0, Math.PI * 2, false)
    expect(pathSignature(a.data)).toBe(pathSignature(b.data))
    // A full circle ends where it starts, at 12 o'clock.
    const end = b.data.slice(-2)
    expect(end[0]).toBeCloseTo(0.5)
    expect(end[1]).toBeCloseTo(1)
  })
})

describe('stack', () => {
  test('diverging', () => {
    const [a, b] = stack([
      [1, -2],
      [3, -1],
    ])
    expect(a).toEqual({ y0: [0, 0], y1: [1, -2] })
    expect(b).toEqual({ y0: [1, -2], y1: [4, -3] })
  })
  test('expand sums to one', () => {
    const out = stack([[1], [3]], 'expand')
    expect(out[1]?.y1[0]).toBeCloseTo(1)
    expect(out[0]?.y1[0]).toBeCloseTo(0.25)
  })
  test('missing values take no space', () => {
    const [a, b] = stack([[Number.NaN], [2]])
    expect(Number.isNaN(a?.y1[0] as number)).toBe(true)
    expect(b?.y1[0]).toBe(2)
  })
})

describe('decimation', () => {
  test('min-max keeps every extreme', () => {
    const n = 100_000
    const xs = Array.from({ length: n }, (_, i) => i / (n - 1))
    const ys = Array.from({ length: n }, (_, i) => Math.sin(i / 50))
    ys[54321] = 99
    ys[777] = -99
    const kept = decimateMinMax(xs, ys, 300)
    expect(kept.length).toBeLessThanOrEqual(300 * 4)
    expect(kept).toContain(54321)
    expect(kept).toContain(777)
    expect(kept[0]).toBe(0)
    expect(kept[kept.length - 1]).toBe(n - 1)
    for (let i = 1; i < kept.length; i++) expect(kept[i] as number).toBeGreaterThan(kept[i - 1] as number)
  })
  test('min-max keeps gaps', () => {
    const n = 10_000
    const xs = Array.from({ length: n }, (_, i) => i / (n - 1))
    const ys = Array.from({ length: n }, (_, i) => (i === 5000 ? Number.NaN : i))
    expect(decimateMinMax(xs, ys, 100)).toContain(5000)
  })
  test('LTTB keeps the threshold and the ends', () => {
    const xs = Array.from({ length: 1000 }, (_, i) => i)
    const ys = xs.map((x) => Math.sin(x / 10))
    const kept = decimateLTTB(xs, ys, 50)
    expect(kept.length).toBe(50)
    expect(kept[0]).toBe(0)
    expect(kept[49]).toBe(999)
  })
})
