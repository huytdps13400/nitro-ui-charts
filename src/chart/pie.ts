// Builds the scene of a pie or donut chart. Every slice is the same path structure (outer arc of
// four Béziers, inner arc of four Béziers or a center point), so native morphs between datasets
// and animates the first appearance as a sweep.

import type { ColorValue } from 'nitro-ui-renderer'
import { arcTo, PathBuilder } from '../core/path'
import { GeometryBuffer, type AnimationSpec, type CalloutContent, type LabelItem, type Layer, type Scene, type SceneColor } from '../core/scene'
import { accessorName, defaultValueFormat, read, readNumber } from './accessors'
import type { InteractionOptions } from './cartesian'
import type { ChartTheme } from './theme'
import type { Accessor, ValueFormatter } from './types'

export interface PieInput<T> {
  data: readonly T[]
  value: Accessor<T, number>
  label: Accessor<T, string>
  colors?: (datum: T, index: number) => ColorValue | undefined
  /** Inner radius as a fraction of the outer radius: 0 for a pie, about 0.6 for a donut. */
  innerRadius: number
  /** Gap between slices, in points at the outer edge. */
  gap: number
  /** Start angle in degrees, clockwise from 12 o'clock. */
  startAngle: number
  /** End angle in degrees; 360 for a full circle, 180 for a half donut (with startAngle -90). */
  endAngle: number
  /** Order slices by value, largest first. */
  sort: boolean
  /** Draw percentage labels on slices larger than this fraction. */
  sliceLabels: false | { minFraction: number; format?: (fraction: number, value: number) => string; color?: ColorValue }
  format?: ValueFormatter
  theme: ChartTheme
  color: (value: ColorValue) => SceneColor
  insets: [number, number, number, number]
  /** Scale text with the system text size. Default true. */
  fontScaling?: boolean
  interaction: InteractionOptions
  animation: AnimationSpec
  enter: boolean
  accessibilityLabel?: string
  /** The plot size in points, so gaps are as wide as asked. */
  plot?: { width: number; height: number }
  /** Slices hidden from the legend, by datum index. */
  hidden?: ReadonlySet<number>
}

export interface BuiltPie<T> {
  scene: Scene
  geometry: number[]
  slots: number[]
  slotOf(index: number): number
  /** What VoiceOver/TalkBack says for a slot, formatted on demand. */
  spokenValue(slot: number): string
  /** Every slice, hidden ones included, for a legend. */
  legend: { key: number; name: string; color: number; hidden: boolean }[]
  describe(slot: number): { index: number; datum: T; label: string; value: number; fraction: number; content: CalloutContent }
}

const SEGMENTS = 4

export function buildPie<T>(input: PieInput<T>): BuiltPie<T> {
  const { data, theme, color } = input
  const geometry = new GeometryBuffer()
  const palette = theme.palette.map(color)
  const raw = data.map((d, i) => Math.max(0, readNumber(d, i, input.value)))
  // A hidden slice keeps its place (and color) with no angle, so showing it again animates it open.
  const values = raw.map((v, i) => (input.hidden?.has(i) === true ? 0 : v))
  const labels = data.map((d, i) => read<T, string>(d, i, input.label) ?? '')
  const order = data.map((_, i) => i)
  if (input.sort) order.sort((a, b) => (raw[b] as number) - (raw[a] as number) || a - b)
  const finite = order.filter((i) => Number.isFinite(raw[i] as number))
  const total = finite.reduce((sum, i) => sum + (values[i] as number), 0)
  const start = (input.startAngle * Math.PI) / 180
  const sweepTotal = ((input.endAngle - input.startAngle) * Math.PI) / 180
  const outer = 0.5
  const inner = Math.max(0, Math.min(0.95, input.innerRadius)) * outer
  const format = input.format ?? defaultValueFormat

  const layers: Layer[] = []
  const sliceLabels: LabelItem[] = []
  const angles: number[] = []
  let angle = start
  // Gap in radians at the outer radius: the square's side in points makes `gap` exact.
  const side = input.plot === undefined ? 240 : Math.max(1, Math.min(input.plot.width, input.plot.height))
  const shown = finite.filter((i) => (values[i] as number) > 0).length
  const gapAngle = total > 0 && shown > 1 ? input.gap / (outer * side) : 0
  const sliceAt = (a0: number, a1: number) => {
    const path = new PathBuilder()
    const pad = Math.min(gapAngle / 2, (a1 - a0) / 2)
    arcTo(path, 0.5, 0.5, outer, a0 + pad, a1 - pad, false, SEGMENTS)
    if (inner > 0) {
      const innerPad = Math.min((gapAngle / 2) * (outer / inner), (a1 - a0) / 2)
      arcTo(path, 0.5, 0.5, inner, a1 - innerPad, a0 + innerPad, true, SEGMENTS)
    } else {
      path.lineTo(0.5, 0.5)
    }
    path.close()
    return path.data
  }
  // Slice ids follow the label, so a slice keeps its identity when the data reorders; a repeated
  // label gets a counter, since native matches layers by id.
  const usedIds = new Map<string, number>()
  finite.forEach((i, k) => {
    const base = `slice-${labels[i] || i}`
    const seen = usedIds.get(base) ?? 0
    usedIds.set(base, seen + 1)
    const fraction = total > 0 ? (values[i] as number) / total : 0
    const a0 = angle
    const a1 = angle + fraction * sweepTotal
    angle = a1
    angles.push(a0, a1)
    const custom = input.colors?.(data[i] as T, i)
    const c = custom === undefined ? (palette[k % palette.length] ?? 0x888888ff) : color(custom)
    layers.push({
      kind: 'path',
      id: seen === 0 ? base : `${base}#${seen}`,
      clip: false,
      space: 'square',
      d: geometry.push(sliceAt(a0, a1)),
      from: input.enter ? geometry.push(sliceAt(start, start)) : undefined,
      fill: { type: 'solid', color: c },
    })
    if (input.sliceLabels !== false && fraction >= input.sliceLabels.minFraction) {
      const mid = (a0 + a1) / 2
      const r = inner > 0 ? (inner + outer) / 2 : outer * 0.62
      sliceLabels.push({
        x: 0.5 + r * Math.sin(mid),
        y: 0.5 + r * Math.cos(mid),
        text: input.sliceLabels.format?.(fraction, values[i] as number) ?? `${Math.round(fraction * 100)}%`,
        align: 'center',
        baseline: 'middle',
        font: { size: 12, weight: 'semibold', color: color(input.sliceLabels.color ?? '#FFFFFF'), tabular: true },
      })
    }
  })
  if (sliceLabels.length > 0) layers.push({ kind: 'labels', id: 'slice-labels', clip: false, space: 'square', items: sliceLabels })

  const slots = finite
  const slotIndex = new Map<number, number>()
  slots.forEach((datum, slot) => slotIndex.set(datum, slot))
  const scene: Scene = {
    version: 1,
    insets: input.insets,
    axes: [],
    layers,
    interaction: {
      mode: input.interaction.enabled && slots.length > 0 ? 'sector' : 'none',
      activation: input.interaction.activation ?? 'longPress',
      longPressMs: 250,
      markers: [],
      haptics: input.interaction.haptics,
      persist: input.interaction.persist ?? true,
      range: false,
      sector: { angles: geometry.push(angles), inner: inner / outer, outer: 1 },
      callout:
        input.interaction.callout === false
          ? undefined
          : {
              background: color(theme.tooltipBackground),
              titleColor: color(theme.tooltipSecondaryText),
              textColor: color(theme.tooltipText),
              secondaryColor: color(theme.tooltipSecondaryText),
              fontSize: 12,
              radius: 8,
              placement: 'point',
            },
    },
    animation: input.animation,
    accessibility: {
      label: input.accessibilityLabel ?? `${inner > 0 ? 'Donut' : 'Pie'} chart: ${accessorName(input.value as Accessor<T, unknown>, 'value')}`,
      summary: finite
        .slice(0, 6)
        .map((i) => `${labels[i]} ${Math.round(((values[i] as number) / (total || 1)) * 100)}%`)
        .join(', '),
      xAxis: { title: 'Slice', kind: 'category', min: 0, max: Math.max(0, slots.length - 1), categories: slots.map((i) => labels[i] as string) },
      yAxis: { title: accessorName(input.value as Accessor<T, unknown>, 'Value'), min: 0, max: Math.max(...slots.map((i) => values[i] as number), 1) },
      series: [
        {
          name: accessorName(input.value as Accessor<T, unknown>, 'Value'),
          x: geometry.push(slots.map((_, k) => k)),
          y: geometry.push(slots.map((i) => values[i] as number)),
        },
      ],
      valueCount: slots.length,
    },
    rtl: false,
    fontScaling: input.fontScaling !== false,
  }
  const legend = finite.map((i, k) => {
    const custom = input.colors?.(data[i] as T, i)
    return { key: i, name: labels[i] as string, color: custom === undefined ? (palette[k % palette.length] ?? 0x888888ff) : color(custom), hidden: input.hidden?.has(i) === true }
  })
  return {
    scene,
    geometry: geometry.values,
    legend,
    slots,
    slotOf: (index) => slotIndex.get(index) ?? -1,
    spokenValue(slot) {
      const i = slots[slot]
      return i === undefined ? '' : `${labels[i]}: ${format(values[i] as number)}, ${Math.round(((values[i] as number) / (total || 1)) * 100)}%`
    },
    describe(slot) {
      const index = slots[slot] ?? 0
      const value = values[index] as number
      const fraction = total > 0 ? value / total : 0
      const layer = layers[slot]
      const c = layer !== undefined && layer.kind === 'path' && layer.fill?.type === 'solid' ? layer.fill.color : 0
      return {
        index,
        datum: data[index] as T,
        label: labels[index] as string,
        value,
        fraction,
        content: { title: labels[index] as string, rows: [{ color: c, name: format(value), value: `${(fraction * 100).toFixed(fraction < 0.1 ? 1 : 0)}%` }] },
      }
    },
  }
}
