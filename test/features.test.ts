/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import { buildCartesian, type CartesianInput } from '../src/chart/cartesian'
import { morphPoints, morphTuples } from '../src/chart/morph'
import { buildPie, type PieInput } from '../src/chart/pie'
import { lightTheme } from '../src/chart/theme'
import { pathSignature } from '../src/core/path'
import type { MarkDescriptor } from '../src/chart/types'

const color = (c: string | number) => (typeof c === 'number' ? c : parseInt(c.replace('#', '').padEnd(8, 'f'), 16) >>> 0)
const interaction = { enabled: true, haptics: true, callout: 'top' as const }
const zoom = { pinch: true, scroll: true, doubleTapReset: true, minPoints: 4, autoScaleY: true }

function input<T>(data: T[], marks: MarkDescriptor<T>[], extra: Partial<CartesianInput<T>> = {}): CartesianInput<T> {
  return {
    data,
    x: 'x' as never,
    marks,
    orientation: 'vertical',
    theme: lightTheme,
    color,
    plot: { width: 300, height: 200 },
    insets: [0, 0, 0, 0],
    interaction,
    animation: { duration: 300, easing: 'easeOut' },
    enter: false,
    ...extra,
  }
}

const slice = (g: number[], r: [number, number]) => g.slice(r[0], r[0] + r[1])
const series = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ x: i, y: f(i) }))

describe('morph', () => {
  test('points interpolate the old drawing at new keys and clamp past its ends', () => {
    const previous = { keys: [0, 10], values: [0, 0, 1, 1], stride: 2 }
    expect(morphPoints(previous, [-5, 5, 20], 2)).toEqual([0, 0, 0.5, 0.5, 1, 1])
    expect(morphPoints(previous, [0, 10], 2)).toBeUndefined()
  })
  test('tuples keep matched keys and enter new ones', () => {
    const previous = { keys: ['a', 'b'], values: [1, 2, 3, 4], stride: 2 }
    expect(morphTuples(previous, ['b', 'c'], 2, () => [9, 9])).toEqual([3, 4, 9, 9])
  })
  test('a line with a new point morphs from the old line in the new structure', () => {
    const line: MarkDescriptor<{ x: number; y: number }>[] = [{ type: 'line', props: { y: 'y', curve: 'linear' } }]
    const first = buildCartesian(input(series(5, (i) => i), line))
    const second = buildCartesian(input(series(6, (i) => i), line, { previous: first.memory }))
    const layer = second.scene.layers.find((l) => l.kind === 'path')
    if (layer?.kind !== 'path' || layer.from === undefined) throw new Error('no morph')
    expect(layer.morph).toBe(true)
    expect(pathSignature(slice(second.geometry, layer.from))).toBe(pathSignature(slice(second.geometry, layer.d)))
    // Same data again: no morph, native animates on its own.
    const third = buildCartesian(input(series(6, (i) => i), line, { previous: second.memory }))
    const again = third.scene.layers.find((l) => l.kind === 'path')
    expect(again?.kind === 'path' ? again.morph : 'none').toBeUndefined()
  })
  test('bars keep their category and new bars grow from the base', () => {
    const bars: MarkDescriptor<{ x: string; y: number }>[] = [{ type: 'bar', props: { y: 'y' } }]
    const first = buildCartesian(input([{ x: 'a', y: 1 }, { x: 'b', y: 2 }], bars))
    const second = buildCartesian(input([{ x: 'a', y: 1 }, { x: 'b', y: 2 }, { x: 'c', y: 3 }], bars, { previous: first.memory }))
    const layer = second.scene.layers.find((l) => l.kind === 'rects')
    if (layer?.kind !== 'rects' || layer.from === undefined) throw new Error('no morph')
    const from = slice(second.geometry, layer.from)
    const old = slice(first.geometry, (first.scene.layers.find((l) => l.kind === 'rects') as { r: [number, number] }).r)
    expect(from.slice(0, 8)).toEqual(old)
    // The new bar starts with zero length.
    expect(from[10]).toBe(from[11])
  })
})

describe('scatter selection', () => {
  test('scatter plots snap to points in two dimensions and keep the selection', () => {
    const points = [
      { x: 1, y: 1 },
      { x: 1, y: 9 },
      { x: 5, y: 5 },
    ]
    const built = buildCartesian(input(points, [{ type: 'scatter', props: { y: 'y' } }]))
    const i = built.scene.interaction
    expect(i.mode).toBe('xy')
    expect(i.persist).toBe(true)
    expect(i.activation).toBe('longPress')
    expect(i.positions2).toBeDefined()
    expect(built.slots.length).toBe(3)
    // Two points share x = 1 but stay separate slots.
    const ys = slice(built.geometry, i.positions2!)
    expect(new Set(ys).size).toBe(3)
  })
})

describe('range selection', () => {
  test('a range reports each series change between its ends', () => {
    const built = buildCartesian(
      input(series(5, (i) => 100 + i * 10), [{ type: 'line', props: { y: 'y', name: 'Price' } }], {
        interaction: { ...interaction, range: true },
      }),
    )
    expect(built.scene.interaction.range).toBe(true)
    const range = built.describeRange(3, 1)
    expect(range.start.index).toBe(1)
    expect(range.end.index).toBe(3)
    expect(range.values[0]?.change).toBe(20)
    expect(range.values[0]?.formatted).toBe('+20 (+18.2%)')
    expect(range.content.rows[0]?.name).toBe('Price')
  })
  test('intraday ranges show times and drop the shared date', () => {
    const day = new Date(2026, 11, 6).getTime()
    const data = Array.from({ length: 5 }, (_, i) => ({ x: new Date(day + i * 3_600_000), y: i }))
    const built = buildCartesian(input(data, [{ type: 'line', props: { y: 'y' } }], { interaction: { ...interaction, range: true } }))
    expect(built.describeRange(1, 3).content.title).toBe('Dec 6, 2026, 1:00 AM – 3:00 AM')
  })
  test('daily data keeps date-only titles', () => {
    const day = new Date(2026, 11, 6).getTime()
    const data = Array.from({ length: 5 }, (_, i) => ({ x: new Date(day + i * 86_400_000), y: i }))
    const built = buildCartesian(input(data, [{ type: 'line', props: { y: 'y' } }], { interaction: { ...interaction, range: true } }))
    expect(built.describeRange(0, 2).content.title).toBe('Dec 6, 2026 – Dec 8, 2026')
  })
  test('pinch zoom turns two-finger ranges off', () => {
    const built = buildCartesian(
      input(series(5, (i) => i), [{ type: 'line', props: { y: 'y' } }], {
        interaction: { ...interaction, range: true },
        viewport: { start: 0, end: 1, revision: 0, zoom },
      }),
    )
    expect(built.scene.interaction.range).toBe(false)
  })
})

describe('viewport', () => {
  test('a zoomed chart keeps full-domain geometry, selects visible slots and fits y to them', () => {
    const data = series(101, (i) => (i < 50 ? i : 1000))
    const line: MarkDescriptor<{ x: number; y: number }>[] = [{ type: 'line', props: { y: 'y' } }]
    const full = buildCartesian(input(data, line, { viewport: { start: 0, end: 1, revision: 0, zoom } }))
    const zoomed = buildCartesian(input(data, line, { viewport: { start: 0, end: 0.25, revision: 0, zoom } }))
    expect(zoomed.scene.viewport).toMatchObject({ axis: 'x', start: 0, end: 0.25, scrollable: true, zoomable: true })
    // Only the visible quarter can be selected.
    expect(zoomed.slots.length).toBe(26)
    // The value axis fits 0..25, not the 1000s outside the window.
    const yAxis = zoomed.scene.axes.find((a) => a.position === 'left')!
    const top = Math.max(...slice(zoomed.geometry, yAxis.ticks))
    expect(top).toBeLessThanOrEqual(1)
    const labels = yAxis.labels.filter((l) => l !== '')
    expect(Number(labels[labels.length - 1])).toBeLessThan(100)
    expect(full.scene.viewport?.minSpan).toBeCloseTo(0.04)
  })
  test('long series: windowed slots, extents and drawing match a full scan', () => {
    const n = 50_000
    const data = Array.from({ length: n }, (_, i) => ({ x: i, y: Math.sin(i / 50) * 10 + (i % 997 === 0 ? 40 : 0) }))
    const line: MarkDescriptor<{ x: number; y: number }>[] = [{ type: 'line', props: { y: 'y' } }]
    for (const [start, end] of [[0.1, 0.2], [0.33, 0.37], [0.5, 0.75]] as const) {
      const built = buildCartesian(input(data, line, { viewport: { start, end, revision: 0, zoom } }))
      // One slot per pixel column: the first datum in it.
      const columns = 300
      const expected: number[] = []
      let last = -1
      for (let i = 0; i < n; i++) {
        const c = i / (n - 1)
        if (c < start - 1e-9 || c > end + 1e-9) continue
        const column = Math.floor(Math.min(1, Math.max(0, (c - start) / (end - start))) * (columns - 1))
        if (column !== last) {
          expected.push(i)
          last = column
        }
      }
      expect(built.slots).toEqual(expected)
      // The value axis covers exactly the visible extremes.
      let lo = Infinity
      let hi = -Infinity
      for (let i = 0; i < n; i++) {
        const c = i / (n - 1)
        if (c < start || c > end) continue
        lo = Math.min(lo, data[i]!.y)
        hi = Math.max(hi, data[i]!.y)
      }
      const { min, max } = built.scene.accessibility!.yAxis!
      expect(min).toBeLessThanOrEqual(lo + 1e-9)
      expect(max).toBeGreaterThanOrEqual(hi - 1e-9)
      expect(max - min).toBeLessThan((hi - lo) * 1.5)
      // The line is drawn around the window only.
      const layer = built.scene.layers.find((l) => l.kind === 'path' && l.id === 'line-0')!
      const d = slice(built.geometry, (layer as { d: [number, number] }).d)
      const xs: number[] = []
      for (let k = 0; k < d.length; ) {
        const code = d[k]
        if (code === 0 || code === 1) {
          xs.push(d[k + 1]!)
          k += 3
        } else if (code === 2) {
          xs.push(d[k + 5]!)
          k += 7
        }
        else k += 1
      }
      const span = end - start
      expect(Math.min(...xs)).toBeLessThan(start)
      expect(Math.min(...xs)).toBeGreaterThan(start - span * 1.2)
      expect(Math.max(...xs)).toBeGreaterThan(end)
      expect(Math.max(...xs)).toBeLessThan(end + span * 1.2)
    }
  })
  test('a new data array is not served from the cache', () => {
    const line: MarkDescriptor<{ x: number; y: number }>[] = [{ type: 'line', props: { y: 'y' } }]
    const a = buildCartesian(input(series(10, (i) => i), line))
    const b = buildCartesian(input(series(10, (i) => 100 - i), line))
    const label = (x: typeof a) => x.scene.axes.find((ax) => ax.position === 'left')!.labels.filter((l) => l !== '')
    expect(label(a)).not.toEqual(label(b))
  })
})

describe('legend', () => {
  test('hidden marks are left out but keep their color', () => {
    const marks: MarkDescriptor<{ x: number; a: number; b: number }>[] = [
      { type: 'line', props: { y: 'a', name: 'A' } },
      { type: 'line', props: { y: 'b', name: 'B' } },
    ]
    const data = [{ x: 0, a: 1, b: 2 }, { x: 1, a: 2, b: 3 }]
    const all = buildCartesian(input(data, marks))
    const some = buildCartesian(input(data, marks, { hiddenMarks: new Set([0]) }))
    expect(all.legend.map((l) => [l.name, l.hidden])).toEqual([
      ['A', false],
      ['B', false],
    ])
    expect(some.legend[0]?.hidden).toBe(true)
    expect(some.legend[1]?.color).toBe(all.legend[1]?.color as number)
    expect(some.scene.layers.filter((l) => l.kind === 'path').map((l) => l.id)).toEqual(['line-1'])
  })
})

describe('pie gap', () => {
  const pie = (plot: { width: number; height: number }): PieInput<{ v: number; l: string }> => ({
    data: [
      { v: 1, l: 'a' },
      { v: 1, l: 'b' },
    ],
    value: 'v',
    label: 'l',
    innerRadius: 0,
    gap: 10,
    startAngle: 0,
    endAngle: 360,
    sort: false,
    sliceLabels: false,
    theme: lightTheme,
    color,
    insets: [0, 0, 0, 0],
    interaction,
    animation: { duration: 0, easing: 'linear' },
    enter: false,
    plot,
  })
  test('gaps are as wide as asked at any size', () => {
    for (const side of [100, 400]) {
      const built = buildPie(pie({ width: side, height: side }))
      const layer = built.scene.layers[0]!
      if (layer.kind !== 'path') throw new Error('no slice')
      const d = slice(built.geometry, layer.d)
      // First point of the first slice: the arc starts half a gap after 12 o'clock.
      const x = d[1] as number
      const halfGap = (x - 0.5) * side
      expect(halfGap).toBeCloseTo(5, 0)
    }
  })
})
