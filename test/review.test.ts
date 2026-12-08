/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import { buildCartesian, type CartesianInput } from '../src/chart/cartesian'
import { morphPoints } from '../src/chart/morph'
import { buildPie, type PieInput } from '../src/chart/pie'
import { lightTheme } from '../src/chart/theme'
import { decimateMinMax } from '../src/core/decimate'
import type { MarkDescriptor } from '../src/chart/types'
import { flatDeps } from '../src/chart/deps'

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
type Row = { x: number | null; y: number }
const line: MarkDescriptor<Row>[] = [{ type: 'line', props: { y: 'y' } }]
const yRange = (b: { scene: { accessibility?: { yAxis?: { min: number; max: number } } } }) => [b.scene.accessibility?.yAxis?.min, b.scene.accessibility?.yAxis?.max]

describe('review fixes', () => {
  test('a missing x keeps the zoomed window correct', () => {
    const data: Row[] = Array.from({ length: 200 }, (_, i) => ({ x: i, y: 1000 + i }))
    data[100] = { x: null, y: 5 }
    const b = buildCartesian(input(data, line, { viewport: { start: 0.6, end: 0.8, revision: 1, zoom } }))
    const [min, max] = yRange(b) as [number, number]
    expect(min).toBeGreaterThan(1100)
    expect(max).toBeLessThanOrEqual(1180)
    expect(b.slots.length).toBeGreaterThan(30)
    expect(b.scene.interaction.mode).not.toBe('none')
  })
  test('an array that grew in place is not served from the cache', () => {
    const data: Row[] = Array.from({ length: 10 }, (_, i) => ({ x: i, y: i }))
    const first = buildCartesian(input(data, line))
    data.push({ x: 10, y: 50 })
    const second = buildCartesian(input(data, line))
    expect(first.slots.length).toBe(10)
    expect(second.slots.length).toBe(11)
    expect(yRange(second)[1]).toBeGreaterThanOrEqual(50)
  })
  test('hiding the bars in the legend keeps the category axis', () => {
    const marks: MarkDescriptor<Row>[] = [
      { type: 'bar', props: { y: 'y' } },
      { type: 'line', props: { y: 'y' } },
    ]
    const data: Row[] = [2024, 2025, 2026].map((x, i) => ({ x, y: i + 1 }))
    const all = buildCartesian(input(data, marks))
    const hidden = buildCartesian(input(data, marks, { hiddenMarks: new Set([0]) }))
    const labels = (b: typeof all) => b.scene.axes.find((a) => a.position === 'bottom')!.labels
    expect(labels(hidden)).toEqual(labels(all))
    expect(labels(all)).toEqual(['2024', '2025', '2026'])
    // Numeric categories read the same in the callout.
    expect(all.describe(0).xLabel).toBe('2024')
  })
  test('decimation ignores missing x values at the ends', () => {
    const n = 10_000
    const xs = Array.from({ length: n }, (_, i) => i / (n - 1))
    xs[n - 1] = Number.NaN
    const ys = xs.map((_, i) => Math.sin(i))
    expect(decimateMinMax(xs, ys, 50).length).toBeLessThan(250)
  })
  test('a zoomed log axis has ticks in the window', () => {
    const data: Row[] = Array.from({ length: 100 }, (_, i) => ({ x: 10 ** (i / 20), y: i }))
    const b = buildCartesian(input(data, line, { xScale: 'log', viewport: { start: 0.5, end: 0.6, revision: 1, zoom } }))
    expect(b.scene.axes.find((a) => a.position === 'bottom')!.labels.length).toBeGreaterThan(0)
  })
  test('zoomed slot picking keeps the first datum after a gap', () => {
    const data: Row[] = []
    for (let i = 0; i < 40_000; i++) if (i < 4400 || i > 4410) data.push({ x: i, y: i % 7 })
    const b = buildCartesian(input(data, line, { viewport: { start: 0.1, end: 0.13, revision: 1, zoom } }))
    const xs = b.slots.map((i) => data[i]!.x as number)
    expect(xs).toContain(4411)
    for (let k = 1; k < xs.length; k++) expect(xs[k]!).toBeGreaterThan(xs[k - 1]!)
  })
  test('excludeFromSelection leaves the series out of the callout', () => {
    const marks: MarkDescriptor<{ x: number; a: number; b: number }>[] = [
      { type: 'line', props: { y: 'a', name: 'A' } },
      { type: 'line', props: { y: 'b', name: 'B', excludeFromSelection: true } },
    ]
    const b = buildCartesian(input([{ x: 0, a: 1, b: 2 }, { x: 1, a: 2, b: 3 }], marks))
    expect(b.describe(0).values.map((v) => v.name)).toEqual(['A'])
  })
  test('grouped bar labels sit on their own bar', () => {
    const marks: MarkDescriptor<{ x: string; a: number; b: number }>[] = [
      { type: 'bar', props: { y: 'a', labels: true } },
      { type: 'bar', props: { y: 'b', labels: true } },
    ]
    const b = buildCartesian(input([{ x: 'q', a: 1, b: 2 }], marks))
    const xs = b.scene.layers.filter((l) => l.kind === 'labels' && l.id.startsWith('bar-')).map((l) => (l.kind === 'labels' ? l.items[0]!.x : 0))
    expect(xs.length).toBe(2)
    expect(xs[0]!).toBeLessThan(0.5)
    expect(xs[1]!).toBeGreaterThan(0.5)
  })
  test('a morph from a line with a gap has no missing values', () => {
    const previous = { keys: [0, 1, 2], values: [0, 0, 0.5, Number.NaN, 1, 1], stride: 2 }
    const current = [0, 0, 0.25, 0.3, 0.5, 0.4, 0.75, 0.6, 1, 1]
    const out = morphPoints(previous, [0, 0.5, 1, 1.5, 2], 2, current)!
    expect(out.every(Number.isFinite)).toBe(true)
  })
  test('pie slices with the same label get distinct ids', () => {
    const pie: PieInput<{ v: number; l: string }> = {
      data: [
        { v: 1, l: 'a' },
        { v: 2, l: 'a' },
      ],
      value: 'v',
      label: 'l',
      innerRadius: 0,
      gap: 0,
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
      plot: { width: 200, height: 200 },
    }
    const ids = buildPie(pie).scene.layers.filter((l) => l.kind === 'path').map((l) => l.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
  test('text follows the system size unless turned off', () => {
    const data: Row[] = [{ x: 0, y: 1 }, { x: 1, y: 2 }]
    expect(buildCartesian(input(data, line)).scene.fontScaling).toBe(true)
    expect(buildCartesian(input(data, line, { fontScaling: false })).scene.fontScaling).toBe(false)
  })
  test('inline option objects, short arrays and dates compare by content', () => {
    const a = flatDeps([{ initial: { start: 0.5, end: 1 } }, [4, 4], { min: new Date(5) }])
    const b = flatDeps([{ initial: { start: 0.5, end: 1 } }, [4, 4], { min: new Date(5) }])
    expect(a.length).toBe(b.length)
    a.forEach((v, i) => expect(Object.is(v, b[i])).toBe(true))
  })
  test('a band area keeps the extremes of its lower edge when decimated', () => {
    const data = Array.from({ length: 20_000 }, (_, i) => ({ x: i, y: 10, lo: i === 12_345 ? -100 : 0 }))
    const marks: MarkDescriptor<(typeof data)[number]>[] = [{ type: 'area', props: { y: 'y', y0: 'lo', curve: 'linear' } }]
    const b = buildCartesian(input(data, marks))
    const layer = b.scene.layers.find((l) => l.kind === 'path')!
    if (layer.kind !== 'path') throw new Error('no area')
    const d = b.geometry.slice(layer.d[0], layer.d[0] + layer.d[1])
    let minY = Infinity
    for (let k = 0; k < d.length; ) {
      const code = d[k]
      if (code === 0 || code === 1) {
        minY = Math.min(minY, d[k + 2]!)
        k += 3
      } else k += code === 2 ? 7 : 1
    }
    expect(minY).toBeLessThan(0.05)
  })
})

describe('spoken values', () => {
  test('scenes carry a slot count, the selected slot is formatted on demand', () => {
    const data = Array.from({ length: 800 }, (_, i) => ({ x: i, y: i * 2 }))
    const b = buildCartesian(input(data, [{ type: 'line', props: { y: 'y', name: 'Speed', format: (v: number) => `${v} km/h` } }]))
    const a11y = b.scene.accessibility!
    expect(a11y.valueCount).toBe(b.slots.length)
    expect('values' in a11y).toBe(false)
    const slot = 5
    const i = b.slots[slot]!
    expect(b.spokenValue(slot)).toBe(`${i}: Speed ${i * 2} km/h`)
    expect(b.spokenValue(-1)).toBe('')
  })
})
