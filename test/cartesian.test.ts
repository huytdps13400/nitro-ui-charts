/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import { buildCartesian, type CartesianInput } from '../src/chart/cartesian'
import { buildPie } from '../src/chart/pie'
import { lightTheme } from '../src/chart/theme'
import { pathSignature } from '../src/core/path'
import type { MarkDescriptor } from '../src/chart/types'

const color = (c: string | number) => (typeof c === 'number' ? c : parseInt(c.replace('#', '').padEnd(8, 'f'), 16) >>> 0)
const interaction = { enabled: true, activation: 'pan' as const, haptics: true, persist: false, callout: 'top' as const }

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
    enter: true,
    ...extra,
  }
}

type D = { x: number; y: number; z?: number }
const data: D[] = [
  { x: 3, y: 10 },
  { x: 1, y: 5 },
  { x: 2, y: Number.NaN },
  { x: 4, y: 20 },
]

describe('cartesian', () => {
  test('lines sort by x, break at gaps, and enter from the baseline', () => {
    const built = buildCartesian(input(data, [{ type: 'line', props: { y: 'y' } }]))
    const layer = built.scene.layers.find((l) => l.kind === 'path')
    expect(layer?.kind).toBe('path')
    if (layer?.kind !== 'path' || layer.from === undefined) throw new Error('no path')
    const d = built.geometry.slice(layer.d[0], layer.d[0] + layer.d[1])
    const from = built.geometry.slice(layer.from[0], layer.from[0] + layer.from[1])
    expect(pathSignature(d)).toBe(pathSignature(from))
    // Two runs: [x=1] alone, then [x=3, x=4].
    expect(pathSignature(d).split('0').length - 1).toBe(2)
    // Slots follow x order and skip nothing with a finite x.
    expect(built.slots).toEqual([1, 2, 0, 3])
    expect(built.describe(3).content.rows[0]?.value).toBe('20')
  })
  test('candlesticks are summarized as one price series', () => {
    const candles = [
      { x: 1, o: 10, h: 14, l: 9, c: 12 },
      { x: 2, o: 12, h: 13, l: 8, c: 11 },
      { x: 3, o: 11, h: 18, l: 11, c: 17 },
    ]
    const built = buildCartesian(input(candles, [{ type: 'candlestick', props: { open: 'o', high: 'h', low: 'l', close: 'c', name: 'Price' } }]))
    const a11y = built.scene.accessibility
    expect(a11y?.label).toBe('Candlestick chart: Price')
    expect(a11y?.summary).toBe('Price rises from 12 to 17, between 8 and 18.')
    // The callout still lists open, high, low, close and the change.
    expect(built.describe(0).content.rows.map((r) => r.name)).toEqual(['Open', 'High', 'Low', 'Close', 'Price change'])
  })
  test('value domain is nice and includes zero for bars', () => {
    const built = buildCartesian(input(data, [{ type: 'bar', props: { y: 'y' } }]))
    expect(built.scene.axes.find((a) => a.position === 'left')?.labels).toEqual(['0', '5', '10', '15', '20'])
    const rects = built.scene.layers.find((l) => l.kind === 'rects')
    if (rects?.kind !== 'rects') throw new Error('no rects')
    // One rect per datum, also for the missing value, so morphing keeps its structure.
    expect(rects.r[1]).toBe(16)
  })
  test('stacked areas use the series below as their base', () => {
    const rows = [
      { x: 0, a: 1, b: 2 },
      { x: 1, a: 2, b: 2 },
    ]
    const built = buildCartesian(
      input(rows, [
        { type: 'area', props: { y: 'a', stack: 's' } },
        { type: 'area', props: { y: 'b', stack: 's' } },
      ]),
    )
    const left = built.scene.axes.find((a) => a.position === 'left')
    expect(left?.labels.at(-1)).toBe('4')
    // Callout shows raw values, not stacked ones.
    expect(built.describe(0).content.rows.map((r) => r.value)).toEqual(['1', '2'])
  })
  test('empty data builds a valid scene', () => {
    const built = buildCartesian(input<D>([], [{ type: 'line', props: { y: 'y' } }]))
    expect(built.scene.interaction.mode).toBe('none')
    expect(() => JSON.stringify(built.scene)).not.toThrow()
  })
  test('large series are decimated to the plot width', () => {
    const big = Array.from({ length: 50_000 }, (_, i) => ({ x: i, y: Math.sin(i) }))
    const built = buildCartesian(input(big, [{ type: 'line', props: { y: 'y' } }]))
    expect(built.geometry.length).toBeLessThan(50_000)
    expect(built.slots.length).toBeLessThanOrEqual(300)
  })
  test('dates make a time axis with calendar labels', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ x: new Date(2026, 2, 1 + i), y: i }))
    const built = buildCartesian(input(rows, [{ type: 'line', props: { y: 'y' } }]))
    const bottom = built.scene.axes.find((a) => a.position === 'bottom')
    expect(bottom?.labels[0]).toMatch(/^Mar \d+/)
  })
  test('horizontal bars put categories on the left, first on top', () => {
    const rows = [
      { x: 'a', y: 1 },
      { x: 'b', y: 2 },
    ]
    const built = buildCartesian(input(rows, [{ type: 'bar', props: { y: 'y' } }], { orientation: 'horizontal' }))
    const left = built.scene.axes.find((a) => a.position === 'left')
    expect(left?.labels).toEqual(['a', 'b'])
    const ticks = built.geometry.slice(left!.ticks[0], left!.ticks[0] + 2)
    expect(ticks[0]).toBeGreaterThan(ticks[1] as number)
  })
})

describe('pie', () => {
  test('slices share one structure and cover the circle', () => {
    const rows = [
      { k: 'a', v: 1 },
      { k: 'b', v: 3 },
      { k: 'c', v: 0 },
    ]
    const built = buildPie({
      data: rows,
      value: 'v',
      label: 'k',
      innerRadius: 0.6,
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
      enter: true,
    })
    const sigs = built.scene.layers.map((l) => (l.kind === 'path' ? pathSignature(built.geometry.slice(l.d[0], l.d[0] + l.d[1])) : ''))
    expect(new Set(sigs).size).toBe(1)
    const angles = built.scene.interaction.sector!.angles
    const a = built.geometry.slice(angles[0], angles[0] + angles[1])
    expect(a.at(-1)).toBeCloseTo(Math.PI * 2)
    expect(built.describe(1).content.rows[0]?.value).toBe('75%')
  })
})
