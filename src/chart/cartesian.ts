// Builds the scene of a cartesian chart from data and marks. Pure: no renderer imports, so unit
// tests run it directly. Colors are resolved through the `color` function of the input.
//
// Marks are computed in (c, v) space: c runs along the category axis (x of a vertical chart) and v
// along the value axis, both normalized 0..1. `orient` maps (c, v) to plot space, so horizontal
// charts reuse every algorithm; curves stay exact because the map is an axis swap and flip.

import type { ColorValue } from 'nitro-ui-renderer'
import { appendCurve, definedRuns, type CurveType } from '../core/curves'
import { decimateMinMax } from '../core/decimate'
import { formatNumber, tickFormatter } from '../core/format'
import { PathBuilder, type PathSink } from '../core/path'
import { bandScale, continuousDomain, linearScale, logScale, timeScale, type BandScale, type ContinuousScale } from '../core/scales'
import {
  GeometryBuffer,
  type AccessibilitySpec,
  type AnimationSpec,
  type AxisSpec,
  type CalloutContent,
  type Fill,
  type InteractionSpec,
  type Layer,
  type LabelItem,
  type Range,
  type Scene,
  type SceneColor,
  type SelectionMarker,
  type Stroke,
} from '../core/scene'
import { stack, type StackOffset } from '../core/stack'
import { ticks as ticksBetween, tickStep } from '../core/ticks'
import { formatDateFull, timeTickFormatter, timeTicks, timeTickInterval } from '../core/time'
import { accessorName, defaultValueFormat, read, readNumber } from './accessors'
import { morphPoints, morphTuples, type MorphKey, type MorphMemory } from './morph'
import { fadeAlpha, type ChartTheme } from './theme'
import type {
  Accessor,
  AxisProps,
  DomainProps,
  FillStyle,
  LegendItem,
  MarkDescriptor,
  RangeValue,
  ScaleType,
  SelectionValue,
  ValueFormatter,
  XValue,
  ZoomOptions,
} from './types'

export interface InteractionOptions {
  /** Turn selection off. */
  enabled: boolean
  /** Undefined: the chart's default, `pan` (`longPress` for scatter plots and pies). */
  activation?: InteractionSpec['activation']
  haptics: boolean
  /** Undefined: the chart's default, off (on for scatter plots and pies). */
  persist?: boolean
  callout: boolean | 'top' | 'point'
  /** Two-finger range selection. Ignored when pinch zoom is on: two fingers zoom then. */
  range?: boolean
}

export interface CartesianInput<T> {
  data: readonly T[]
  x: Accessor<T, XValue>
  xScale?: ScaleType
  yScale?: 'linear' | 'log'
  marks: readonly MarkDescriptor<T>[]
  orientation: 'vertical' | 'horizontal'
  xAxis?: AxisProps
  yAxis?: AxisProps
  y2Axis?: AxisProps
  xDomain?: DomainProps
  yDomain?: DomainProps
  y2Domain?: DomainProps
  /** Space between bands, 0..1. */
  bandPadding?: number
  theme: ChartTheme
  color: (value: ColorValue) => SceneColor
  /** Plot size in points. Before the first layout it is a guess. */
  plot: { width: number; height: number }
  insets: [number, number, number, number]
  interaction: InteractionOptions
  animation: AnimationSpec
  /** The first scene of the chart: marks grow from their baseline. */
  enter: boolean
  locale?: string
  /** Formats the x value in the callout and for accessibility. */
  formatX?: (x: XValue) => string
  accessibilityLabel?: string
  rtl?: boolean
  /** Scale text with the system text size. Default true. */
  fontScaling?: boolean
  /** Zoom and scroll: the visible window of the x domain (0..1) and the gestures. */
  viewport?: { start: number; end: number; revision: number; zoom: Required<ZoomOptions> }
  /** What the previous scene drew, so data with new items morphs instead of crossfading. */
  previous?: MorphMemory
  /** Marks hidden from the legend, by index among the chart's marks. */
  hiddenMarks?: ReadonlySet<number>
}

/** One end of a range selection. */
export interface RangeEnd<T> {
  index: number
  datum: T
  x: XValue
  xLabel: string
}

interface Series<T> {
  key: string
  name: string
  color: SceneColor
  axis: 'y' | 'y2'
  format: ValueFormatter
  /** Raw value of datum i, shown in the callout. */
  value: (i: number) => number
  /** Normalized position of the selection marker for datum i (NaN: none). */
  marker?: (i: number) => number
  hidden: boolean
  /** Left out of selection: no marker, no callout row, not in `onSelect`. */
  excluded: boolean
  /**
   * How the spoken summary describes this series. `false` leaves it out (the open, high and low of
   * a candle); `low`/`high` give the range from other values (a candle's close spans low to high).
   */
  summary?: false | { name: string; low: (i: number) => number; high: (i: number) => number }
  /** Unused here: the generic parameter ties the series to its data type. */
  datum?: T
}

export interface BuiltCartesian<T> {
  scene: Scene
  geometry: number[]
  /** Datum index of each selection slot native reports. */
  slots: number[]
  /** Callout content and selection details of a slot. */
  describe(slot: number): { index: number; datum: T; x: XValue; xLabel: string; values: SelectionValue[]; content: CalloutContent }
  /** Slot of a datum index, or -1. */
  slotOf(index: number): number
  /** What VoiceOver/TalkBack says for a slot, formatted on demand. */
  spokenValue(slot: number): string
  /** Callout content and details of a two-finger range between two slots. */
  describeRange(a: number, b: number): { start: RangeEnd<T>; end: RangeEnd<T>; values: RangeValue[]; content: CalloutContent }
  /** Every series mark, hidden ones included, for a legend. */
  legend: LegendItem[]
  /** What this scene draws, by layer: the `previous` of the next build. */
  memory: MorphMemory
}

type XKind = 'linear' | 'log' | 'time' | 'band'

function isDate(value: unknown): value is Date {
  return value instanceof Date
}

function xToNumber(value: XValue | undefined): number {
  if (typeof value === 'number') return value
  if (isDate(value)) return value.getTime()
  return Number.NaN
}

function resolveFill(fill: FillStyle | undefined, fallback: SceneColor, color: (c: ColorValue) => SceneColor, from: [number, number], to: [number, number]): Fill {
  if (fill === undefined) return { type: 'solid', color: fallback }
  if (typeof fill === 'object') {
    if (fill.colors.length === 0) return { type: 'solid', color: fallback }
    const colors = fill.colors.map(color)
    const n = colors.length
    const stops: [number, SceneColor][] = colors.map((c, i) => [fill.positions?.[i] ?? (n === 1 ? 0 : i / (n - 1)), c])
    return { type: 'linear', from, to, stops }
  }
  return { type: 'solid', color: color(fill) }
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value))
}

/** Maps (c, v) to plot space. */
class OrientedPath implements PathSink {
  constructor(
    private readonly target: PathSink,
    private readonly horizontal: boolean,
  ) {}
  private x(c: number, v: number) {
    return this.horizontal ? v : c
  }
  private y(c: number, v: number) {
    return this.horizontal ? 1 - c : v
  }
  moveTo(c: number, v: number) {
    this.target.moveTo(this.x(c, v), this.y(c, v))
  }
  lineTo(c: number, v: number) {
    this.target.lineTo(this.x(c, v), this.y(c, v))
  }
  cubicTo(c1: number, v1: number, c2: number, v2: number, c: number, v: number) {
    this.target.cubicTo(this.x(c1, v1), this.y(c1, v1), this.x(c2, v2), this.y(c2, v2), this.x(c, v), this.y(c, v))
  }
  close() {
    this.target.close()
  }
}

interface ValueAxisState {
  scale: ContinuousScale
  ticks: number[]
  step: number
  base: number
}

const defaultAnimation: AnimationSpec = { duration: 350, easing: 'easeOut' }

// ---- Work that depends only on the data ------------------------------------------------------
// Zooming and scrolling rebuild the scene up to once per frame. Reading columns, scaling x and
// decimating cost O(n) and do not depend on the window, so they are kept per data array (data is
// treated as immutable, as React props are) and per accessor key. Function accessors are not
// cached: their identity usually changes on every render.
const dataCache = new WeakMap<readonly unknown[], Map<string, unknown>>()

/** `n` copies of `value`, shared: a constant baseline must keep its identity for the caches below. */
function constantColumn(data: readonly unknown[], value: number): number[] {
  return cachedFor(data, `k:${value}`, () => new Array<number>(data.length).fill(value))
}

function cachedFor<V>(data: readonly unknown[], key: string | undefined, make: () => V): V {
  if (key === undefined) return make()
  // The length is part of the key: an array that grew in place (a live feed) is not served stale.
  key = `${(data as readonly unknown[]).length}|${key}`
  let entries = dataCache.get(data)
  if (entries === undefined) {
    entries = new Map()
    dataCache.set(data, entries)
  }
  if (entries.has(key)) return entries.get(key) as V
  const value = make()
  entries.set(key, value)
  return value
}

/** A numeric column, shared between builds while `data` and a key accessor stay the same. */
function column<T>(data: readonly T[], accessor: Accessor<T, number> | undefined): number[] {
  const make = () => data.map((d, i) => readNumber(d, i, accessor))
  return typeof accessor === 'string' ? cachedFor(data, `n:${accessor}`, make) : make()
}

/** Smallest and largest finite value of `hi` (and `lo`, unless `hiOnly`) at `indices`, or all. */
function extentOf(lo: readonly number[], hi: readonly number[], hiOnly: boolean, positive: boolean, indices?: readonly number[]): [number, number] {
  const scan = (): [number, number] => {
    let min = Infinity
    let max = -Infinity
    const count = indices === undefined ? hi.length : indices.length
    for (let k = 0; k < count; k++) {
      const i = indices === undefined ? k : (indices[k] as number)
      const h = hi[i] as number
      if (h === h && h !== Infinity && h !== -Infinity && (!positive || h > 0)) {
        if (h < min) min = h
        if (h > max) max = h
      }
      if (hiOnly) continue
      const l = lo[i] as number
      if (l === l && l !== Infinity && l !== -Infinity && (!positive || l > 0)) {
        if (l < min) min = l
        if (l > max) max = l
      }
    }
    return [min, max]
  }
  if (indices !== undefined) return scan()
  // The whole series: the same for every window, so kept with the column.
  let perLo = extentCache.get(hi)
  const key = `${hiOnly}|${positive}`
  const hit = perLo?.get(lo)?.get(key)
  if (hit !== undefined) return hit
  const result = scan()
  if (perLo === undefined) {
    perLo = new WeakMap()
    extentCache.set(hi, perLo)
  }
  let byKey = perLo.get(lo)
  if (byKey === undefined) {
    byKey = new Map()
    perLo.set(lo, byKey)
  }
  byKey.set(key, result)
  return result
}
/**
 * The extent of a run of `order` positions. Minimum and maximum per block of 64 positions are
 * kept with the column, so a window costs its two partial blocks plus one step per whole block.
 */
function runExtent(lo: readonly number[], hi: readonly number[], hiOnly: boolean, positive: boolean, order: readonly number[], a: number, b: number): [number, number] {
  const size = 64
  const key = `${hiOnly}|${positive}`
  let perKey = blockCache.get(hi)
  let blocks = perKey?.get(key)
  if (blocks === undefined || blocks.lo !== lo || blocks.order !== order) {
    const count = Math.ceil(order.length / size)
    const mins = new Float64Array(count)
    const maxs = new Float64Array(count)
    for (let k = 0; k < count; k++) {
      const [min, max] = extentOf(lo, hi, hiOnly, positive, order.slice(k * size, Math.min(order.length, (k + 1) * size)))
      mins[k] = min
      maxs[k] = max
    }
    blocks = { lo, order, mins, maxs }
    if (perKey === undefined) {
      perKey = new Map()
      blockCache.set(hi, perKey)
    }
    perKey.set(key, blocks)
  }
  let min = Infinity
  let max = -Infinity
  const take = ([x, y]: [number, number]) => {
    if (x < min) min = x
    if (y > max) max = y
  }
  const firstWhole = Math.ceil(a / size)
  const lastWhole = Math.floor(b / size)
  if (firstWhole >= lastWhole) {
    take(extentOf(lo, hi, hiOnly, positive, order.slice(a, b)))
    return [min, max]
  }
  take(extentOf(lo, hi, hiOnly, positive, order.slice(a, firstWhole * size)))
  for (let k = firstWhole; k < lastWhole; k++) take([blocks.mins[k] as number, blocks.maxs[k] as number])
  take(extentOf(lo, hi, hiOnly, positive, order.slice(lastWhole * size, b)))
  return [min, max]
}
const blockCache = new WeakMap<readonly number[], Map<string, { lo: readonly number[]; order: readonly number[]; mins: Float64Array; maxs: Float64Array }>>()

const extentCache = new WeakMap<readonly number[], WeakMap<readonly number[], Map<string, [number, number]>>>()

/** Decimated draw indices per values array and resolution. */
const decimationCache = new WeakMap<readonly number[], Map<string, number[]>>()

export function buildCartesian<T>(input: CartesianInput<T>): BuiltCartesian<T> {
  const { data, theme, color, orientation } = input
  const horizontal = orientation === 'horizontal'
  const n = data.length
  const geometry = new GeometryBuffer()
  const categoryLength = Math.max(1, horizontal ? input.plot.height : input.plot.width)
  const valueLength = Math.max(1, horizontal ? input.plot.width : input.plot.height)
  const hiddenMarks = input.hiddenMarks
  const isHidden = (mark: MarkDescriptor<T>, index: number) => ('hidden' in mark.props && mark.props.hidden === true) || hiddenMarks?.has(index) === true
  const entries = input.marks.map((mark, index) => ({ mark, index })).filter((e) => !isHidden(e.mark, e.index))
  const marks = entries.map((e) => e.mark)
  /** Index of each drawn mark among all marks: ids and colors stay put when a mark is hidden. */
  const origin = entries.map((e) => e.index)
  // The x scale follows every mark, hidden ones included, so hiding a series in the legend does not
  // turn a category axis into a numeric one.
  const hasBars = input.marks.some((m) => m.type === 'bar')
  const hasCandles = input.marks.some((m) => m.type === 'candlestick')
  const palette = theme.palette.map(color)
  const markColor = new Map<number, SceneColor>()
  {
    let k = 0
    input.marks.forEach((mark, index) => {
      if (mark.type !== 'line' && mark.type !== 'area' && mark.type !== 'bar' && mark.type !== 'scatter') return
      const custom = (mark.props as { color?: ColorValue }).color
      markColor.set(index, custom === undefined ? (palette[k++ % palette.length] ?? 0x2563ebff) : color(custom))
    })
  }
  const seriesColor = (m: number) => markColor.get(origin[m] as number) ?? 0x2563ebff

  // ---- Viewport -----------------------------------------------------------------------------
  // Geometry stays in full-domain coordinates; native maps the visible window onto the plot, so
  // scrolling needs no new scene. Decimation works at a power-of-two zoom level: panning at one
  // zoom keeps the same points and the scenes stay compatible.
  const zoom = input.viewport?.zoom
  const vStart = Math.max(0, Math.min(1, input.viewport?.start ?? 0))
  const vEnd = Math.max(vStart + 1e-6, Math.min(1, input.viewport?.end ?? 1))
  const span = vEnd - vStart
  const zoomed = span < 0.999
  const zoomLevel = zoomed ? 2 ** Math.ceil(Math.log2(1 / span) - 1e-9) : 1
  const fullLength = categoryLength * zoomLevel

  // ---- X values and category scale --------------------------------------------------------
  const categoryTickCount = Math.max(2, Math.floor(categoryLength / (horizontal ? 40 : 64)))
  const onlyScatter = input.marks.length > 0 && input.marks.every((m) => m.type === 'scatter' || m.type === 'referenceLine' || m.type === 'referenceArea')
  const valueTickCount = input.yAxis?.tickCount ?? Math.max(2, Math.floor(valueLength / (horizontal ? 80 : 44)))
  const xKey =
    typeof input.x === 'string'
      ? `x:${input.x}|${input.xScale}|${JSON.stringify(input.xDomain ?? null)}|${input.bandPadding}|${hasBars}|${hasCandles}|${onlyScatter}|${categoryTickCount}`
      : undefined
  const prepared = cachedFor(data, xKey, () => {
    const rawX: (XValue | undefined)[] = new Array(n)
    let sawDate = false
    let sawString = false
    for (let i = 0; i < n; i++) {
      const value = read<T, XValue>(data[i] as T, i, input.x)
      rawX[i] = value
      if (isDate(value)) sawDate = true
      else if (typeof value === 'string') sawString = true
    }
    const xKind: XKind = input.xScale ?? (sawString ? 'band' : sawDate ? (hasBars && !hasCandles ? 'band' : 'time') : hasBars ? 'band' : 'linear')

    // c position of each datum (center of its band for band scales), and the band thickness.
    const cs = new Array<number>(n)
    let band: BandScale | undefined
    let xScale: ContinuousScale | undefined
    let bandwidth = 0
    let categoryKey: string[] | undefined
    if (xKind === 'band') {
      categoryKey = rawX.map((x) => (isDate(x) ? String(x.getTime()) : x === undefined ? '' : String(x)))
      const unique: string[] = []
      const seen = new Set<string>()
      for (const key of categoryKey) {
        if (!seen.has(key)) {
          seen.add(key)
          unique.push(key)
        }
      }
      band = bandScale(unique, { paddingInner: input.bandPadding ?? (hasBars ? 0.25 : 0), paddingOuter: hasBars ? undefined : 0.5 })
      bandwidth = band.bandwidth
      for (let i = 0; i < n; i++) cs[i] = band.center(categoryKey[i] as string)
    } else {
      let lo = Infinity
      let hi = -Infinity
      const xs = rawX.map(xToNumber)
      for (const value of xs) {
        if (!Number.isFinite(value)) continue
        if (xKind === 'log' && value <= 0) continue
        if (value < lo) lo = value
        if (value > hi) hi = value
      }
      // Bars and candles on a continuous axis need half a step of room at both ends.
      let minGap = Infinity
      if (hasBars || hasCandles) {
        const sorted = xs.filter(Number.isFinite).sort((a, b) => a - b)
        for (let i = 1; i < sorted.length; i++) {
          const gap = (sorted[i] as number) - (sorted[i - 1] as number)
          if (gap > 0 && gap < minGap) minGap = gap
        }
        if (!Number.isFinite(minGap)) minGap = hi > lo ? (hi - lo) / 10 : 1
        if (Number.isFinite(lo) && input.xDomain?.min === undefined) lo -= minGap / 2
        if (Number.isFinite(hi) && input.xDomain?.max === undefined) hi += minGap / 2
      }
      const domainKind = xKind === 'time' ? 'time' : xKind === 'log' ? 'log' : 'linear'
      const domain = continuousDomain(
        lo,
        hi,
        {
          min: input.xDomain?.min === undefined ? undefined : xToNumber(input.xDomain.min),
          max: input.xDomain?.max === undefined ? undefined : xToNumber(input.xDomain.max),
          zero: input.xDomain?.zero ?? false,
          // Lines run edge to edge; point clouds get round bounds and room for their dots.
          nice: input.xDomain?.nice ?? (onlyScatter ? 10 : false),
          padding: input.xDomain?.padding,
        },
        categoryTickCount,
        domainKind,
      )
      xScale = xKind === 'time' ? timeScale(domain) : xKind === 'log' ? logScale(domain) : linearScale(domain)
      for (let i = 0; i < n; i++) cs[i] = xScale.normalize(xs[i] as number)
      if (Number.isFinite(minGap)) bandwidth = Math.abs(xScale.normalize(domain[0] + minGap) - xScale.normalize(domain[0])) * 0.8
    }

    // Datum order along the category axis. Lines need it; band scales keep data order.
    // Missing x values (NaN) sort last, so binary searches over the ordered positions stay valid.
    const order = Array.from({ length: n }, (_, i) => i)
    if (xKind !== 'band') {
      let sorted = true
      for (let i = 0; i < n && sorted; i++) {
        const c = cs[i] as number
        if (c !== c || (i > 0 && c < (cs[i - 1] as number))) sorted = false
      }
      if (!sorted) {
        const at = (i: number) => {
          const c = cs[i] as number
          return c === c ? c : Infinity
        }
        order.sort((a, b) => {
          const ca = at(a)
          const cb = at(b)
          return ca < cb ? -1 : ca > cb ? 1 : a - b
        })
      }
    }
    return { rawX, xKind, cs, band, xScale, bandwidth, categoryKey, order, orderedCs: order.map((i) => cs[i] as number), sortedByC: xKind !== 'band' }
  })
  const { rawX, xKind, cs, band, xScale, bandwidth, categoryKey, order, orderedCs, sortedByC } = prepared

  // Times of day appear in callouts when the data has them (intraday series).
  // Dates parsed from 'YYYY-MM-DD' are UTC midnight: those count as whole days too.
  let timeUnit: 'day' | 'minute' | undefined
  const unitOfTime = () =>
    (timeUnit ??= cachedFor(data, xKey === undefined ? undefined : `unit|${xKey}`, () => {
      let local = true
      let utc = true
      for (const v of rawX) {
        const t = isDate(v) ? v : typeof v === 'number' ? new Date(v) : undefined
        if (t === undefined || Number.isNaN(t.getTime())) continue
        if (t.getHours() !== 0 || t.getMinutes() !== 0) local = false
        if (t.getUTCHours() !== 0 || t.getUTCMinutes() !== 0) utc = false
        if (!local && !utc) return 'minute' as const
      }
      return 'day' as const
    }))
  const formatXDefault = (x: XValue | undefined): string => {
    if (x === undefined) return ''
    if (input.formatX !== undefined) return input.formatX(x)
    if (isDate(x)) return formatDateFull(x.getTime(), unitOfTime(), input.locale)
    // Numbers on a category axis (years on a bar chart) read as the axis labels do.
    if (typeof x === 'number') return xKind === 'time' ? formatDateFull(x, unitOfTime(), input.locale) : xKind === 'band' ? String(x) : defaultValueFormat(x)
    return x
  }

  // Data inside the zoomed window: the value axis fits it when `autoScaleY` is on.
  let visible: readonly number[] | undefined
  /** Sorted along x, the window is one run of `order` (positions `a` to `b`), found by binary search. */
  let visibleRun: [number, number] | undefined
  if (zoomed && zoom?.autoScaleY === true) {
    const margin = bandwidth / 2
    if (sortedByC) {
      visibleRun = [lowerBound(orderedCs, vStart - margin), lowerBound(orderedCs, vEnd + margin, true)]
    } else {
      const inside: number[] = []
      for (let i = 0; i < n; i++) {
        const c = cs[i] as number
        if (c + margin >= vStart && c - margin <= vEnd) inside.push(i)
      }
      visible = inside
    }
  }

  // ---- Values and stacks --------------------------------------------------------------------
  type Resolved = { lo: number[]; hi: number[] }
  const resolved = new Map<number, Resolved>()
  const stackGroups = new Map<string, { offset: StackOffset; members: number[] }>()
  marks.forEach((mark, m) => {
    if ((mark.type === 'area' || mark.type === 'bar') && mark.props.stack !== undefined) {
      const key = `${mark.type}:${mark.props.axis ?? 'y'}:${mark.props.stack}`
      const group = stackGroups.get(key) ?? { offset: mark.props.stackOffset ?? (mark.type === 'bar' ? 'diverging' : 'none'), members: [] }
      group.members.push(m)
      stackGroups.set(key, group)
    }
  })
  for (const group of stackGroups.values()) {
    const series = group.members.map((m) => {
      const mark = marks[m] as Extract<MarkDescriptor<T>, { type: 'area' | 'bar' }>
      return column(data, mark.props.y)
    })
    // Stacks are kept with the data when every member reads a field by name.
    const names = group.members.map((m) => (marks[m] as Extract<MarkDescriptor<T>, { type: 'area' | 'bar' }>).props.y)
    const stackKey = names.every((y) => typeof y === 'string') ? `stack|${group.offset}|${names.join('|')}` : undefined
    const stacked = cachedFor(data, stackKey, () => stack(series, group.offset))
    group.members.forEach((m, k) => {
      const s = stacked[k]
      if (s !== undefined) resolved.set(m, { lo: s.y0, hi: s.y1 })
    })
  }
  marks.forEach((mark, m) => {
    if (resolved.has(m)) return
    switch (mark.type) {
      case 'line':
      case 'scatter': {
        const hi = column(data, mark.props.y)
        resolved.set(m, { lo: hi, hi })
        break
      }
      case 'area': {
        const hi = column(data, mark.props.y)
        const y0 = mark.props.y0
        const lo = typeof y0 === 'number' ? constantColumn(data, y0) : y0 === undefined ? constantColumn(data, 0) : column(data, y0)
        resolved.set(m, { lo, hi })
        break
      }
      case 'bar': {
        const hi = column(data, mark.props.y)
        const base = mark.props.base ?? 0
        resolved.set(m, { lo: constantColumn(data, base), hi })
        break
      }
      case 'candlestick': {
        resolved.set(m, {
          lo: column(data, mark.props.low),
          hi: column(data, mark.props.high),
        })
        break
      }
      default:
        break
    }
  })
  const expandAxes = new Set<string>()
  for (const [key, group] of stackGroups) if (group.offset === 'expand') expandAxes.add(key.split(':')[1] as string)

  // ---- Value scales -------------------------------------------------------------------------
  const valueAxis = (axis: 'y' | 'y2'): ValueAxisState | undefined => {
    let lo = Infinity
    let hi = -Infinity
    let used = false
    let zeroDefault = false
    const extend = (value: number) => {
      if (!Number.isFinite(value)) return
      if (input.yScale === 'log' && value <= 0) return
      if (value < lo) lo = value
      if (value > hi) hi = value
    }
    marks.forEach((mark, m) => {
      const props = mark.props as { axis?: 'y' | 'y2' }
      if ((props.axis ?? 'y') !== axis) return
      if (mark.type === 'referenceLine') {
        if (mark.props.y !== undefined && mark.props.extendDomain !== false) extend(mark.props.y)
        return
      }
      if (mark.type === 'referenceArea') return
      used = true
      if (mark.type === 'bar' || mark.type === 'area') zeroDefault = true
      const r = resolved.get(m)
      if (r === undefined) return
      // The implicit zero base of an unstacked area or bar is not data: `zero` decides whether the
      // domain reaches it. Otherwise the mark is clipped at the bottom of the plot.
      const implicitBase =
        (mark.type === 'area' && mark.props.y0 === undefined && mark.props.stack === undefined) ||
        (mark.type === 'bar' && mark.props.base === undefined && mark.props.stack === undefined)
      const [a, b] =
        visibleRun !== undefined
          ? runExtent(r.lo, r.hi, implicitBase, input.yScale === 'log', order, visibleRun[0], visibleRun[1])
          : extentOf(r.lo, r.hi, implicitBase, input.yScale === 'log', visible)
      extend(a)
      extend(b)
    })
    if (!used) return undefined
    const props = axis === 'y' ? input.yDomain : input.y2Domain
    const kind = input.yScale === 'log' ? 'log' : 'linear'
    const expand = expandAxes.has(axis)
    const count = (axis === 'y' ? input.yAxis : input.y2Axis)?.tickCount ?? valueTickCount
    const domain = expand
      ? ([0, 1] as [number, number])
      : continuousDomain(
          lo,
          hi,
          {
            zero: props?.zero ?? zeroDefault,
            nice: props?.nice ?? true,
            min: props?.min === undefined ? undefined : xToNumber(props.min),
            max: props?.max === undefined ? undefined : xToNumber(props.max),
            padding: props?.padding ?? (zeroDefault ? 0 : 0.05),
          },
          count,
          kind,
        )
    const scale = kind === 'log' ? logScale(domain) : linearScale(domain)
    const ticks = (axis === 'y' ? input.yAxis : input.y2Axis)?.tickValues?.map((v) => xToNumber(v as number | Date)) ?? scale.ticks(count)
    const baseValue = kind === 'log' ? domain[0] : Math.min(Math.max(0, domain[0]), domain[1])
    return { scale, ticks, step: scale.tickStep(count), base: clamp01(scale.normalize(baseValue)) }
  }
  const yState = valueAxis('y') ?? valueAxisFallback(input, valueTickCount)
  const y2State = valueAxis('y2')
  const vOf = (axis: 'y' | 'y2' | undefined, value: number) => {
    const state = axis === 'y2' && y2State !== undefined ? y2State : yState
    return state.scale.normalize(value)
  }
  const baseOf = (axis: 'y' | 'y2' | undefined) => (axis === 'y2' && y2State !== undefined ? y2State : yState).base

  // ---- Bar slots ----------------------------------------------------------------------------
  // Each unstacked bar series and each bar stack gets one slot inside the band.
  const barSlots = new Map<number, number>()
  let slotCount = 0
  const stackSlot = new Map<string, number>()
  marks.forEach((mark, m) => {
    if (mark.type !== 'bar') return
    if (mark.props.stack !== undefined) {
      const key = `${mark.props.axis ?? 'y'}:${mark.props.stack}`
      let slot = stackSlot.get(key)
      if (slot === undefined) {
        slot = slotCount++
        stackSlot.set(key, slot)
      }
      barSlots.set(m, slot)
    } else {
      barSlots.set(m, slotCount++)
    }
  })

  // ---- Layers -------------------------------------------------------------------------------
  const layers: Layer[] = []
  const series: Series<T>[] = []
  /** Scatter points that can be selected in `xy` mode: datum, series, and position. */
  const scatterPoints: { i: number; s: number; c: number; v: number }[] = []
  const labels: LabelItem[] = []
  const labelFont = { size: theme.labelSize, weight: 'medium' as const, color: color(theme.labelColor), tabular: true }
  /** Points per unit of the full category axis. */
  const pixelsPerCategory = categoryLength / span
  const memory: MorphMemory = new Map()
  const previous = input.enter ? undefined : input.previous
  const keyOf = (i: number): MorphKey => (categoryKey !== undefined ? (categoryKey[i] as string) : xToNumber(rawX[i]))

  const pathLayer = (build: (sink: PathSink) => void): { d: Range; signature: number } => {
    const path = new PathBuilder()
    build(new OrientedPath(path, horizontal))
    return { d: geometry.push(path.data), signature: path.count }
  }

  /** Indices of datum `order` positions to draw for a series, decimated to the plot's pixels. */
  // Min–max decimation keeps the same points under any increasing or decreasing map of the values,
  // so it runs on the raw values and is shared between windows and value scales.
  const drawIndices = (values: readonly number[]) => nearWindow(allDrawIndices(values))
  /**
   * Zoomed in, a series is drawn one window to each side of the visible one (and one point more,
   * so lines run off the edges): enough for native to scroll until the next scene arrives, and a
   * fraction of the work for long series.
   */
  const nearWindow = (indices: readonly number[]): readonly number[] => {
    if (!zoomed || !sortedByC || indices.length < 64) return indices
    const at = (k: number) => cs[indices[k] as number] as number
    const search = (x: number) => {
      let lo = 0
      let hi = indices.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (at(mid) < x) lo = mid + 1
        else hi = mid
      }
      return lo
    }
    const first = Math.max(0, search(vStart - span) - 1)
    const last = Math.min(indices.length, search(vEnd + span) + 1)
    return first === 0 && last === indices.length ? indices : indices.slice(first, last)
  }
  // Decimation levels. One pass over the data builds the finest shared level (a quarter of the
  // data or less); every coarser level is derived from it, so a new zoom level costs a fraction of
  // a pass. Deeper zoom levels decimate only the data around the window.
  const finestLength = categoryLength * Math.max(1, 2 ** Math.floor(Math.log2(n / (16 * categoryLength))))
  const decimated = (values: readonly number[], length: number, make: () => number[]) => {
    if (xKey === undefined) return make()
    const key = `${length}|${xKey}`
    let perValues = decimationCache.get(values)
    const hit = perValues?.get(key)
    if (hit !== undefined) return hit
    const picked = make()
    if (perValues === undefined) {
      perValues = new Map()
      decimationCache.set(values, perValues)
    }
    perValues.set(key, picked)
    return picked
  }
  /** Min–max decimation of datum indices `at` (ascending along x) to `length` columns. */
  const decimateAt = (values: readonly number[], at: readonly number[], length: number) => {
    const xs = new Array<number>(at.length)
    for (let k = 0; k < at.length; k++) xs[k] = cs[at[k] as number] as number
    const picked = decimateMinMax(xs, values, length, at)
    for (let k = 0; k < picked.length; k++) picked[k] = at[picked[k] as number] as number
    return picked
  }
  const allDrawIndices = (values: readonly number[]): readonly number[] => {
    if (n <= fullLength * 4) return order
    if (fullLength > finestLength * 1.5 && sortedByC) {
      // Deeper than the shared levels: only the data near the window.
      const a = lowerBound(orderedCs, vStart - span * 1.1)
      const b = lowerBound(orderedCs, vEnd + span * 1.1, true)
      return decimateAt(values, order.slice(a, b), fullLength)
    }
    const finest = decimated(values, finestLength, () => decimateAt(values, order, finestLength))
    if (fullLength >= finestLength) return finest
    return decimated(values, fullLength, () => decimateAt(values, finest, fullLength))
  }

  marks.forEach((mark, m) => {
    const id = `${mark.type}-${origin[m]}`
    switch (mark.type) {
      case 'referenceArea': {
        const p = mark.props
        const c1 = p.x1 === undefined ? 0 : categoryPosition(p.x1)
        const c2 = p.x2 === undefined ? 1 : categoryPosition(p.x2)
        const v1 = p.y1 === undefined ? 0 : vOf(p.axis, p.y1)
        const v2 = p.y2 === undefined ? 1 : vOf(p.axis, p.y2)
        if (![c1, c2, v1, v2].every(Number.isFinite)) return
        const c = color(p.color ?? theme.palette[0] ?? '#888')
        const { d } = pathLayer((sink) => {
          sink.moveTo(c1, v1)
          sink.lineTo(c2, v1)
          sink.lineTo(c2, v2)
          sink.lineTo(c1, v2)
          sink.close()
        })
        layers.unshift({ kind: 'path', id, clip: true, space: 'plot', d, fill: { type: 'solid', color: fadeAlpha(c, p.opacity ?? 0.12) } })
        if (p.label !== undefined) {
          const [x, y] = toPlot(Math.min(c1, c2), Math.max(v1, v2))
          labels.push({ x, y, text: p.label, dx: 4, dy: 4, align: 'start', baseline: 'top', font: { ...labelFont, color: c } })
        }
        return
      }
      case 'referenceLine': {
        const p = mark.props
        const c = color(p.color ?? theme.labelColor)
        const stroke: Stroke = { color: c, width: p.width ?? 1, dash: p.dash ?? [4, 4] }
        let segment: [number, number, number, number] | undefined
        let labelAt: [number, number] | undefined
        if (p.y !== undefined) {
          const v = vOf(p.axis, p.y)
          if (!Number.isFinite(v)) return
          segment = [...toPlot(0, v), ...toPlot(1, v)] as [number, number, number, number]
          labelAt = toPlot(p.labelPosition === 'start' ? 0 : 1, v)
        } else if (p.x !== undefined) {
          const cpos = categoryPosition(p.x)
          if (!Number.isFinite(cpos)) return
          segment = [...toPlot(cpos, 0), ...toPlot(cpos, 1)] as [number, number, number, number]
          labelAt = toPlot(cpos, 1)
        }
        if (segment === undefined) return
        layers.push({ kind: 'segments', id, clip: true, space: 'plot', s: geometry.push(segment), stroke })
        if (p.label !== undefined && labelAt !== undefined) {
          const isY = p.y !== undefined
          labels.push({
            x: labelAt[0],
            y: labelAt[1],
            text: p.label,
            dx: isY ? (p.labelPosition === 'start' ? 4 : -4) : 4,
            dy: isY ? -3 : 2,
            align: isY ? (p.labelPosition === 'start' ? 'start' : 'end') : 'start',
            baseline: isY ? 'bottom' : 'top',
            font: { ...labelFont, color: c },
            // A halo keeps the label readable where a series crosses it.
            background: fadeAlpha(color(theme.background), 0.8),
            padding: 2,
            radius: 3,
          })
        }
        return
      }
      case 'line': {
        const p = mark.props
        const values = resolved.get(m)?.hi ?? []
        const c = seriesColor(m)
        const curve: CurveType = p.curve ?? 'monotone'
        const indices = drawIndices(values)
        const ics = indices.map((i) => cs[i] as number)
        const ivs = indices.map((i) => vOf(p.axis, values[i] as number))
        const runs = definedRuns(ics, ivs, p.connectGaps === true)
        const base = baseOf(p.axis)
        const build = (vs: readonly number[], csAt: readonly number[] = ics) =>
          pathLayer((sink) => {
            for (const run of runs) appendCurve(sink, run.map((k) => csAt[k] as number), run.map((k) => vs[k] as number), curve)
          })
        const { d } = build(ivs)
        const keys = indices.map(keyOf)
        const drawn = interleave(ics, ivs)
        memory.set(id, { keys, values: drawn, stride: 2 })
        const morphed = morphPoints(previous?.get(id), keys, 2, drawn)
        const morphFrom = morphed === undefined ? undefined : build(channel(morphed, 2, 1), channel(morphed, 2, 0)).d
        let stroke: Stroke = { color: c, width: p.width ?? 2, dash: p.dash, cap: 'round', join: 'round' }
        if (p.threshold !== undefined) {
          const t = clamp01(vOf(p.axis, p.threshold.value))
          const above = p.threshold.above === undefined ? c : color(p.threshold.above)
          const below = p.threshold.below === undefined ? color(theme.negative) : color(p.threshold.below)
          stroke = {
            ...stroke,
            gradient: {
              from: [0, 0],
              to: horizontal ? [1, 0] : [0, 1],
              stops: [
                [0, below],
                [t, below],
                [t, above],
                [1, above],
              ],
            },
          }
        }
        layers.push({
          kind: 'path',
          id,
          clip: true,
          space: 'plot',
          d,
          from: morphFrom ?? (input.enter ? build(ivs.map(() => base)).d : undefined),
          morph: morphFrom !== undefined || undefined,
          stroke,
        })
        if (p.points !== undefined && p.points !== false) {
          const pts: number[] = []
          const from: number[] = []
          const pointKeys: MorphKey[] = []
          for (let k = 0; k < ics.length; k++) {
            const v = ivs[k] as number
            if (!Number.isFinite(v)) continue
            pts.push(...toPlot(ics[k] as number, v))
            from.push(...toPlot(ics[k] as number, base))
            pointKeys.push(keys[k] as MorphKey)
          }
          const options = typeof p.points === 'object' ? p.points : {}
          const pointsId = `${id}-points`
          memory.set(pointsId, { keys: pointKeys, values: pts, stride: 2 })
          const morphPts = morphTuples(previous?.get(pointsId), pointKeys, 2, (k) => from.slice(k * 2, k * 2 + 2))
          layers.push({
            kind: 'points',
            id: pointsId,
            clip: false,
            space: 'plot',
            p: geometry.push(pts),
            from: morphPts !== undefined ? geometry.push(morphPts) : input.enter ? geometry.push(from) : undefined,
            morph: morphPts !== undefined || undefined,
            radius: options.radius ?? 3,
            color: options.color === undefined ? c : color(options.color),
            stroke: { color: color(theme.background), width: 1.5 },
            shape: 'circle',
          })
        }
        series.push({
          key: id,
          name: p.name ?? accessorName(p.y as Accessor<T, unknown>, `Series ${series.length + 1}`),
          color: c,
          axis: p.axis ?? 'y',
          format: p.format ?? defaultValueFormat,
          value: (i) => values[i] as number,
          marker: p.excludeFromSelection === true ? undefined : (i) => vOf(p.axis, values[i] as number),
          hidden: false,
          excluded: p.excludeFromSelection === true,
        })
        return
      }
      case 'area': {
        const p = mark.props
        const r = resolved.get(m)
        if (r === undefined) return
        const c = seriesColor(m)
        const curve: CurveType = p.curve ?? 'monotone'
        // A band or stacked area has two moving edges: decimation keeps the extremes of both.
        const twoEdges = p.stack !== undefined || (p.y0 !== undefined && typeof p.y0 !== 'number')
        const indices = twoEdges ? mergeByX(drawIndices(r.hi), drawIndices(r.lo), cs) : drawIndices(r.hi)
        const ics = indices.map((i) => cs[i] as number)
        const top = indices.map((i) => vOf(p.axis, r.hi[i] as number))
        const bottom = indices.map((i) => {
          const v = vOf(p.axis, r.lo[i] as number)
          return Number.isFinite(v) ? v : baseOf(p.axis)
        })
        const runs = definedRuns(ics, top, p.connectGaps === true)
        const base = baseOf(p.axis)
        const buildArea = (tops: readonly number[], bottoms: readonly number[], csAt: readonly number[] = ics) =>
          pathLayer((sink) => {
            for (const run of runs) {
              const rc = run.map((k) => csAt[k] as number)
              appendCurve(sink, rc, run.map((k) => tops[k] as number), curve)
              const reversed = [...run].reverse()
              appendCurve(sink, reversed.map((k) => csAt[k] as number), reversed.map((k) => bottoms[k] as number), curve, true)
              sink.close()
            }
          })
        const buildLine = (tops: readonly number[], csAt: readonly number[] = ics) =>
          pathLayer((sink) => {
            for (const run of runs) appendCurve(sink, run.map((k) => csAt[k] as number), run.map((k) => tops[k] as number), curve)
          })
        const keys = indices.map(keyOf)
        const drawn = interleave(ics, top, bottom)
        memory.set(id, { keys, values: drawn, stride: 3 })
        const morphed = morphPoints(previous?.get(id), keys, 3, drawn)
        const morphCs = morphed === undefined ? undefined : channel(morphed, 3, 0)
        const morphTop = morphed === undefined ? undefined : channel(morphed, 3, 1)
        const morphBottom = morphed === undefined ? undefined : channel(morphed, 3, 2)
        let vmax = 0
        for (const v of top) if (Number.isFinite(v) && v > vmax) vmax = v
        const gradientFrom: [number, number] = horizontal ? [vmax, 0] : [0, vmax]
        const gradientTo: [number, number] = horizontal ? [base, 0] : [0, base]
        const fill: Fill =
          p.fill === undefined
            ? {
                type: 'linear',
                from: gradientFrom,
                to: gradientTo,
                stops: [
                  [0, fadeAlpha(c, p.fillOpacity ?? 0.32)],
                  [1, fadeAlpha(c, (p.fillOpacity ?? 0.32) * 0.08)],
                ],
              }
            : resolveFill(p.fill, c, color, gradientFrom, gradientTo)
        const collapsed = top.map(() => base)
        layers.push({
          kind: 'path',
          id,
          clip: true,
          space: 'plot',
          d: buildArea(top, bottom).d,
          from: morphed !== undefined ? buildArea(morphTop!, morphBottom!, morphCs).d : input.enter ? buildArea(collapsed, collapsed).d : undefined,
          morph: morphed !== undefined || undefined,
          fill,
        })
        if (p.line !== false) {
          const lineStyle = typeof p.line === 'object' ? p.line : {}
          layers.push({
            kind: 'path',
            id: `${id}-line`,
            clip: true,
            space: 'plot',
            d: buildLine(top).d,
            from: morphed !== undefined ? buildLine(morphTop!, morphCs).d : input.enter ? buildLine(collapsed).d : undefined,
            morph: morphed !== undefined || undefined,
            stroke: { color: lineStyle.color === undefined ? c : color(lineStyle.color), width: lineStyle.width ?? 2, dash: lineStyle.dash, cap: 'round', join: 'round' },
          })
        }
        const raw = column(data, p.y)
        series.push({
          key: id,
          name: p.name ?? accessorName(p.y as Accessor<T, unknown>, `Series ${series.length + 1}`),
          color: c,
          axis: p.axis ?? 'y',
          format: p.format ?? defaultValueFormat,
          value: (i) => raw[i] as number,
          marker: p.excludeFromSelection === true ? undefined : (i) => vOf(p.axis, r.hi[i] as number),
          hidden: false,
          excluded: p.excludeFromSelection === true,
        })
        return
      }
      case 'bar': {
        const p = mark.props
        const r = resolved.get(m)
        if (r === undefined) return
        const c = seriesColor(m)
        const slot = barSlots.get(m) ?? 0
        const groupGap = slotCount > 1 ? 0.08 : 0
        const slotWidth = (bandwidth * (1 - groupGap * (slotCount - 1))) / Math.max(1, slotCount)
        const thicknessFactor = p.thickness ?? 1
        const thickness = slotWidth * thicknessFactor
        const rects: number[] = []
        const from: number[] = []
        const colors: number[] = []
        const raw = column(data, p.y)
        const base = baseOf(p.axis)
        const valueLabels: LabelItem[] = []
        const labelFormat = typeof p.labels === 'object' ? (p.labels.format ?? p.format ?? defaultValueFormat) : (p.format ?? defaultValueFormat)
        const barKeys: MorphKey[] = []
        for (const i of order) {
          barKeys.push(keyOf(i))
          const center = cs[i] as number
          const start = center - bandwidth / 2 + slot * (slotWidth + bandwidth * groupGap) + (slotWidth - thickness) / 2
          let lo = vOf(p.axis, r.lo[i] as number)
          let hi = vOf(p.axis, r.hi[i] as number)
          if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isFinite(start)) {
            lo = base
            hi = base
          }
          const position = horizontal ? 1 - start - thickness : start
          rects.push(position, thickness, lo, hi)
          from.push(position, thickness, base, base)
          const custom = p.colors?.(data[i] as T, i)
          colors.push(custom === undefined ? c : color(custom))
          if (p.labels !== undefined && p.labels !== false && Number.isFinite(raw[i] as number)) {
            // Past the bar's end, or just inside it (`position: 'inside'`), centered on this bar.
            const inside = typeof p.labels === 'object' && p.labels.position === 'inside'
            const outward = (hi >= lo) !== inside
            const gap = inside ? 6 : 4
            const [x, y] = toPlot(start + thickness / 2, hi)
            const custom = typeof p.labels === 'object' ? p.labels.color : undefined
            valueLabels.push({
              x,
              y,
              text: labelFormat(raw[i] as number),
              dx: horizontal ? (outward ? gap : -gap) : 0,
              dy: horizontal ? 0 : outward ? -gap : gap,
              align: horizontal ? (outward ? 'start' : 'end') : 'center',
              baseline: horizontal ? 'middle' : outward ? 'bottom' : 'top',
              font: { ...labelFont, color: custom !== undefined ? color(custom) : inside ? 0xffffffff : color(theme.labelColor) },
            })
          }
        }
        const fillFrom: [number, number] = horizontal ? [1, 0] : [0, 1]
        const fillTo: [number, number] = [0, 0]
        memory.set(id, { keys: barKeys, values: rects, stride: 4 })
        const morphRects = morphTuples(previous?.get(id), barKeys, 4, (k) => from.slice(k * 4, k * 4 + 4))
        layers.push({
          kind: 'rects',
          id,
          clip: true,
          space: 'plot',
          r: geometry.push(rects),
          from: morphRects !== undefined ? geometry.push(morphRects) : input.enter ? geometry.push(from) : undefined,
          morph: morphRects !== undefined || undefined,
          horizontal,
          fill: resolveFill(p.fill, c, color, fillFrom, fillTo),
          colors: p.colors === undefined ? undefined : geometry.push(colors),
          radius: p.radius ?? Math.min(6, Math.max(0, thickness * pixelsPerCategory * 0.25)),
          radiusBase: p.stack !== undefined ? false : undefined,
        })
        if (valueLabels.length > 0) layers.push({ kind: 'labels', id: `${id}-labels`, clip: false, space: 'plot', items: valueLabels, keepInside: true })
        series.push({
          key: id,
          name: p.name ?? accessorName(p.y as Accessor<T, unknown>, `Series ${series.length + 1}`),
          color: c,
          axis: p.axis ?? 'y',
          format: p.format ?? defaultValueFormat,
          value: (i) => raw[i] as number,
          hidden: false,
          excluded: p.excludeFromSelection === true,
        })
        return
      }
      case 'scatter': {
        const p = mark.props
        const values = resolved.get(m)?.hi ?? []
        const c = seriesColor(m)
        const pts: number[] = []
        const from: number[] = []
        const sizes: number[] = []
        const colors: number[] = []
        const sizeAccessor = typeof p.size === 'number' ? undefined : p.size
        const sizeValues = sizeAccessor === undefined ? [] : column(data, sizeAccessor)
        let smin = Infinity
        let smax = -Infinity
        for (const s of sizeValues) {
          if (!Number.isFinite(s) || s < 0) continue
          smin = Math.min(smin, s)
          smax = Math.max(smax, s)
        }
        const [rmin, rmax] = p.sizeRange ?? [3, 14]
        const base = baseOf(p.axis)
        const pointKeys: MorphKey[] = []
        const seriesIndex = series.length
        for (const i of order) {
          const cpos = cs[i] as number
          const v = vOf(p.axis, values[i] as number)
          if (!Number.isFinite(cpos) || !Number.isFinite(v)) continue
          pts.push(...toPlot(cpos, v))
          from.push(...toPlot(cpos, base))
          pointKeys.push(i)
          if (p.excludeFromSelection !== true) scatterPoints.push({ i, s: seriesIndex, c: cpos, v })
          if (sizeAccessor !== undefined) {
            const s = sizeValues[i] as number
            // Area, not radius, encodes the value: radius grows with the square root.
            const t = smax > smin && Number.isFinite(s) ? Math.sqrt((s - smin) / (smax - smin)) : 0.5
            sizes.push(rmin + (rmax - rmin) * t)
          }
          const custom = p.colors?.(data[i] as T, i)
          colors.push(custom === undefined ? c : color(custom))
        }
        memory.set(id, { keys: pointKeys, values: pts, stride: 2 })
        const morphPts = morphTuples(previous?.get(id), pointKeys, 2, (k) => from.slice(k * 2, k * 2 + 2))
        layers.push({
          kind: 'points',
          id,
          // Dots at the domain edge stay whole instead of being cut in half, unless zoomed in.
          clip: zoomed,
          space: 'plot',
          p: geometry.push(pts),
          from: morphPts !== undefined ? geometry.push(morphPts) : input.enter ? geometry.push(from) : undefined,
          morph: morphPts !== undefined || undefined,
          radius: typeof p.size === 'number' ? p.size : 4,
          sizes: sizeAccessor === undefined ? undefined : geometry.push(sizes),
          color: fadeAlpha(c, p.opacity ?? (sizeAccessor === undefined ? 1 : 0.7)),
          colors: p.colors === undefined ? undefined : geometry.push(colors.map((x) => fadeAlpha(x, p.opacity ?? (sizeAccessor === undefined ? 1 : 0.7)))),
          shape: p.shape ?? 'circle',
        })
        series.push({
          key: id,
          name: p.name ?? accessorName(p.y as Accessor<T, unknown>, `Series ${series.length + 1}`),
          color: c,
          axis: p.axis ?? 'y',
          format: p.format ?? defaultValueFormat,
          value: (i) => values[i] as number,
          marker: p.excludeFromSelection === true ? undefined : (i) => vOf(p.axis, values[i] as number),
          hidden: false,
          excluded: p.excludeFromSelection === true,
        })
        return
      }
      case 'candlestick': {
        const p = mark.props
        const up = color(p.upColor ?? theme.positive)
        const down = color(p.downColor ?? theme.negative)
        const thickness = bandwidth * (p.thickness ?? 0.7)
        const wicks: number[] = []
        const wickColors: number[] = []
        const bodies: number[] = []
        const bodyFrom: number[] = []
        const bodyColors: number[] = []
        const opens = column(data, p.open)
        const closes = column(data, p.close)
        const highs = column(data, p.high)
        const lows = column(data, p.low)
        const candleKeys: MorphKey[] = []
        for (const i of order) {
          candleKeys.push(keyOf(i))
          const cpos = cs[i] as number
          const o = vOf(p.axis, opens[i] as number)
          const cl = vOf(p.axis, closes[i] as number)
          const h = vOf(p.axis, highs[i] as number)
          const l = vOf(p.axis, lows[i] as number)
          const valid = [cpos, o, cl, h, l].every(Number.isFinite)
          const rising = (closes[i] as number) >= (opens[i] as number)
          const col = rising ? up : down
          const mid = valid ? (o + cl) / 2 : 0
          if (p.ohlc === true) {
            // Vertical high-low line plus open tick on the left and close tick on the right.
            const segs = valid
              ? [cpos, l, cpos, h, cpos - thickness / 2, o, cpos, o, cpos, cl, cpos + thickness / 2, cl]
              : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
            for (let s = 0; s < 3; s++) {
              const [c1, v1, c2, v2] = segs.slice(s * 4, s * 4 + 4) as [number, number, number, number]
              wicks.push(...toPlot(c1, v1), ...toPlot(c2, v2))
              wickColors.push(valid ? col : 0)
            }
            continue
          }
          wicks.push(...(valid ? [...toPlot(cpos, l), ...toPlot(cpos, h)] : [0, 0, 0, 0]))
          wickColors.push(valid ? col : 0)
          const start = cpos - thickness / 2
          const position = horizontal ? 1 - start - thickness : start
          bodies.push(valid ? position : 0, valid ? thickness : 0, valid ? o : 0, valid ? cl : 0)
          bodyFrom.push(valid ? position : 0, valid ? thickness : 0, mid, mid)
          bodyColors.push(col)
        }
        const wickStride = p.ohlc === true ? 12 : 4
        memory.set(`${id}-wicks`, { keys: candleKeys, values: wicks, stride: wickStride })
        const morphWicks = morphTuples(previous?.get(`${id}-wicks`), candleKeys, wickStride, (k) => wicks.slice(k * wickStride, (k + 1) * wickStride))
        layers.push({
          kind: 'segments',
          id: `${id}-wicks`,
          clip: true,
          space: 'plot',
          s: geometry.push(wicks),
          from: morphWicks === undefined ? undefined : geometry.push(morphWicks),
          morph: morphWicks !== undefined || undefined,
          stroke: { color: up, width: p.wickWidth ?? 1 },
          colors: geometry.push(wickColors),
        })
        if (p.ohlc !== true) {
          memory.set(id, { keys: candleKeys, values: bodies, stride: 4 })
          const morphBodies = morphTuples(previous?.get(id), candleKeys, 4, (k) => bodyFrom.slice(k * 4, k * 4 + 4))
          layers.push({
            kind: 'rects',
            id,
            clip: true,
            space: 'plot',
            r: geometry.push(bodies),
            from: morphBodies !== undefined ? geometry.push(morphBodies) : input.enter ? geometry.push(bodyFrom) : undefined,
            morph: morphBodies !== undefined || undefined,
            horizontal,
            fill: { type: 'solid', color: up },
            colors: geometry.push(bodyColors),
            radius: 1,
            radiusBase: true,
            minLength: 1,
          })
        }
        const format = p.format ?? defaultValueFormat
        const name = p.name ?? 'Price'
        for (const [label, values] of [
          ['Open', opens],
          ['High', highs],
          ['Low', lows],
          ['Close', closes],
        ] as const) {
          series.push({
            key: `${id}-${label}`,
            name: `${label}`,
            color: up,
            axis: p.axis ?? 'y',
            format,
            value: (i) => values[i] as number,
            hidden: false,
            excluded: p.excludeFromSelection === true,
            summary: label === 'Close' ? { name, low: (i) => lows[i] as number, high: (i) => highs[i] as number } : false,
          })
        }
        series.push({
          key: `${id}-change`,
          name: `${name} change`,
          color: down,
          axis: p.axis ?? 'y',
          format: (v) => (v >= 0 ? '+' : '') + format(v),
          value: (i) => (closes[i] as number) - (opens[i] as number),
          hidden: false,
          excluded: p.excludeFromSelection === true,
          summary: false,
        })
        return
      }
    }
  })
  if (labels.length > 0) layers.push({ kind: 'labels', id: 'reference-labels', clip: false, space: 'plot', items: labels })

  // ---- Axes ---------------------------------------------------------------------------------
  const axes: AxisSpec[] = []
  const gridStroke = (value: AxisProps['grid'], fallback: boolean): Stroke | undefined => {
    if (value === false || (value === undefined && !fallback)) return undefined
    const style = typeof value === 'object' ? value : {}
    return { color: color(style.color ?? theme.gridColor), width: style.width ?? theme.gridWidth, dash: style.dash ?? theme.gridDash }
  }
  const lineStroke = (value: AxisProps['line'], fallback: boolean): Stroke | undefined => {
    if (value === false || (value === undefined && !fallback)) return undefined
    const style = typeof value === 'object' ? value : {}
    return { color: color(style.color ?? theme.axisColor), width: style.width ?? 1, dash: style.dash }
  }
  const font = (props: AxisProps | undefined) => ({
    size: props?.labelSize ?? theme.labelSize,
    weight: 'regular' as const,
    color: color(props?.labelColor ?? theme.labelColor),
    tabular: true,
  })

  // Category axis.
  const xProps = input.xAxis
  if (xProps?.hidden !== true) {
    let positions: number[] = []
    let texts: string[] = []
    if (band !== undefined && categoryKey !== undefined) {
      const firstIndex = new Map<string, number>()
      categoryKey.forEach((key, i) => {
        if (!firstIndex.has(key)) firstIndex.set(key, i)
      })
      positions = band.domain.map((key) => band!.center(key))
      const values = band.domain.map((key) => {
        const raw = rawX[firstIndex.get(key) ?? 0]
        return raw
      })
      texts = values.map((raw, i) => {
        if (xProps?.format !== undefined) return xProps.format(isDate(raw) ? raw.getTime() : (raw ?? ''), i, band!.domain)
        if (isDate(raw)) return formatDateFull(raw.getTime(), 'day', input.locale).replace(/, \d{4}$/, '')
        return raw === undefined ? '' : String(raw)
      })
    } else if (xScale !== undefined) {
      let count = xProps?.tickCount ?? categoryTickCount
      let [d0, d1] = xScale.domain
      if (zoomed) {
        // Ticks for the window and half a window on each side, ready before the next scene when
        // scrolling. Native draws the labels inside the plot.
        const a = Math.max(0, vStart - span / 2)
        const b = Math.min(1, vEnd + span / 2)
        count = (count * (b - a)) / span
        d0 = xScale.invert(a)
        d1 = xScale.invert(b)
      }
      const values =
        xProps?.tickValues?.map((v) => xToNumber(v as number | Date)) ??
        (xKind === 'time' ? timeTicks(d0, d1, count) : xKind === 'log' ? logScale([d0, d1]).ticks(count) : ticksBetween(d0, d1, count))
      positions = values.map((v) => xScale!.normalize(v))
      if (xProps?.format !== undefined) {
        texts = values.map((v, i) => xProps.format!(v, i, values))
      } else if (xKind === 'time') {
        const formatter = timeTickFormatter(timeTickInterval(d0, d1, count), input.locale)
        // The first label in view carries the date context (day, year), not one left of the window.
        const first = zoomed ? Math.max(0, values.findIndex((v) => xScale!.normalize(v) >= vStart - 1e-9)) : 0
        const shown = first > 0 ? values.slice(first) : values
        texts = values.map((v, i) => (i < first ? formatter(v, i, values) : formatter(v, i - first, shown)))
      } else if (xKind === 'log') {
        texts = values.map((v) => logLabel(v))
      } else {
        const f = tickFormatter(tickStep(d0, d1, count), Math.max(Math.abs(d0), Math.abs(d1)))
        texts = values.map(f)
      }
    }
    const keep = positions.map((p) => p >= -1e-9 && p <= 1 + 1e-9)
    axes.push({
      position: horizontal ? (xProps?.position === 'right' ? 'right' : 'left') : xProps?.position === 'top' ? 'top' : 'bottom',
      ticks: geometry.push(positions.filter((_, i) => keep[i]).map((p) => (horizontal ? 1 - p : p))),
      labels: texts.filter((_, i) => keep[i]),
      font: font(xProps),
      labelGap: xProps?.labelGap ?? 6,
      line: lineStroke(xProps?.line, !horizontal),
      grid: gridStroke(xProps?.grid, false),
      tickLength: xProps?.ticks === true ? 4 : 0,
      hideOverlapping: true,
      minLabelGap: 8,
      size: xProps?.size,
      inside: xProps?.inside,
      title: xProps?.title === undefined ? undefined : { text: xProps.title, font: font(xProps) },
    })
  }

  const valueAxisSpec = (state: ValueAxisState, props: AxisProps | undefined, secondary: boolean) => {
    const [d0, d1] = state.scale.domain
    const values = state.ticks.filter((v) => v >= Math.min(d0, d1) - 1e-9 && v <= Math.max(d0, d1) + 1e-9)
    let texts: string[]
    if (props?.format !== undefined) texts = values.map((v, i) => props.format!(v, i, values))
    else if (state.scale.kind === 'log') texts = values.map((v) => logLabel(v))
    else if (expandAxes.has(secondary ? 'y2' : 'y')) texts = values.map((v) => `${Math.round(v * 100)}%`)
    else {
      const f = tickFormatter(state.step, Math.max(Math.abs(d0), Math.abs(d1)))
      texts = values.map(f)
    }
    const positions = values.map((v) => state.scale.normalize(v))
    const position: AxisSpec['position'] = horizontal ? (secondary ? 'top' : 'bottom') : secondary ? 'right' : (props?.position === 'right' ? 'right' : 'left')
    axes.push({
      position,
      ticks: geometry.push(positions),
      labels: texts,
      font: font(props),
      labelGap: props?.labelGap ?? 8,
      line: lineStroke(props?.line, false),
      grid: secondary ? gridStroke(props?.grid, false) : gridStroke(props?.grid, true),
      tickLength: props?.ticks === true ? 4 : 0,
      hideOverlapping: true,
      minLabelGap: horizontal ? 8 : 2,
      size: props?.size,
      inside: props?.inside,
      title: props?.title === undefined ? undefined : { text: props.title, font: font(props) },
    })
  }
  if (input.yAxis?.hidden !== true) valueAxisSpec(yState, input.yAxis, false)
  if (y2State !== undefined && input.y2Axis?.hidden !== true) valueAxisSpec(y2State, input.y2Axis, true)

  // ---- Selection ----------------------------------------------------------------------------
  // Slots are the positions native snaps to: categories, x values (one per point column for very
  // large series), or single points in a scatter plot. Zoomed in, only the visible ones.
  const inView = (c: number) => !zoomed || (c >= vStart - 1e-9 && c <= vEnd + 1e-9)
  const xyMode = onlyScatter && scatterPoints.length > 0
  let slots: number[]
  /** For `xy` slots: the series of each slot. */
  let slotSeries: number[] | undefined
  if (xyMode) {
    const picked = scatterPoints.filter((pt) => inView(pt.c))
    slots = picked.map((pt) => pt.i)
    slotSeries = picked.map((pt) => pt.s)
  } else if (band !== undefined && categoryKey !== undefined) {
    const first = new Map<string, number>()
    categoryKey.forEach((key, i) => {
      if (!first.has(key)) first.set(key, i)
    })
    slots = band.domain.map((key) => first.get(key) ?? 0).filter((i) => inView(cs[i] as number))
  } else {
    const pickSlots = () => {
      const columns = Math.max(1, Math.floor(categoryLength))
      if (sortedByC && zoomed) {
        const a = lowerBound(orderedCs, vStart - 1e-9)
        const b = lowerBound(orderedCs, vEnd + 1e-9, true)
        if (b - a > columns * 8) {
          // Long runs: the first datum of each pixel column, found by binary search.
          // Gaps in the data are jumped over: the next datum starts whichever column it falls in.
          const picked: number[] = []
          let at = a
          while (at < b) {
            picked.push(order[at] as number)
            if (columns < 2) break
            const column = Math.floor(clamp01(((orderedCs[at] as number) - vStart) / span) * (columns - 1))
            if (column + 1 >= columns) break
            at = Math.max(at + 1, lowerBound(orderedCs, vStart + ((column + 1) / (columns - 1)) * span))
          }
          return picked
        }
      }
      const window = sortedByC && zoomed ? order.slice(lowerBound(orderedCs, vStart - 1e-9), lowerBound(orderedCs, vEnd + 1e-9, true)) : order
      const valid = window.filter((i) => Number.isFinite(cs[i] as number) && inView(cs[i] as number))
      if (valid.length <= categoryLength * 2) return valid
      const picked: number[] = []
      let last = -1
      for (const i of valid) {
        const column = Math.floor(clamp01(((cs[i] as number) - vStart) / span) * (columns - 1))
        if (column !== last) {
          picked.push(i)
          last = column
        }
      }
      return picked
    }
    // Zoomed out, the slots depend only on the data and the plot width.
    slots = zoomed || xKey === undefined ? pickSlots() : cachedFor(data, `slots|${xKey}|${Math.floor(categoryLength)}`, pickSlots)
  }
  const slotIndex = new Map<number, number>()
  slots.forEach((datum, slot) => {
    if (!slotIndex.has(datum)) slotIndex.set(datum, slot)
  })
  const selectable = series.filter((s) => !s.hidden && !s.excluded)
  const markerSeries = selectable.filter((s) => s.marker !== undefined)
  const markers: SelectionMarker[] = markerSeries.map((s) => {
    const k = series.indexOf(s)
    return {
      values: geometry.push(slots.map((i, slot) => (slotSeries !== undefined && slotSeries[slot] !== k ? Number.NaN : s.marker!(i)))),
      color: s.color,
      radius: xyMode ? 6 : 4.5,
      ringColor: color(theme.background),
      ringWidth: 2,
    }
  })
  const positions = slots.map((i) => {
    const c = cs[i] as number
    return horizontal ? 1 - c : c
  })
  const crosshair: Stroke = { color: color(theme.crosshairColor), width: 1 }
  const dashedCrosshair: Stroke = { ...crosshair, dash: [3, 3] }
  const calloutPlacement = input.interaction.callout === 'point' || xyMode ? 'point' : 'top'
  const pinch = zoom?.pinch === true
  const mode: InteractionSpec['mode'] = !input.interaction.enabled || n === 0 || slots.length === 0 ? 'none' : xyMode ? 'xy' : horizontal ? 'y' : 'x'
  const interaction: InteractionSpec = {
    mode,
    positions: geometry.push(positions),
    positions2: xyMode ? geometry.push(scatterPoints.filter((pt) => inView(pt.c)).map((pt) => toPlot(pt.c, pt.v)[1])) : undefined,
    maxDistance: xyMode ? 32 : undefined,
    // Points are tapped, not scrubbed: a drag over a scatter plot would fight the scroll view.
    activation: input.interaction.activation ?? (xyMode ? 'longPress' : 'pan'),
    longPressMs: 250,
    crosshair: xyMode ? { x: dashedCrosshair, y: dashedCrosshair } : hasBars && !hasCandles ? undefined : horizontal ? { y: crosshair } : { x: crosshair },
    band: !xyMode && hasBars && !hasCandles ? { thickness: (band?.step ?? bandwidth * 1.2), color: fadeAlpha(color(theme.crosshairColor), 0.16) } : undefined,
    markers,
    haptics: input.interaction.haptics,
    persist: input.interaction.persist ?? xyMode,
    range: input.interaction.range === true && !pinch && (mode === 'x' || mode === 'y'),
    rangeFill: fadeAlpha(color(theme.crosshairColor), 0.12),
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
            placement: calloutPlacement,
          },
  }

  // ---- Accessibility ------------------------------------------------------------------------
  const a11ySeries = series.filter((s) => !s.hidden && s.summary !== false).slice(0, 8)
  const a11yX = slots.map((i) => (band !== undefined ? slotIndex.get(i) ?? 0 : xToNumber(rawX[i])))
  const accessibility: AccessibilitySpec = {
    label: input.accessibilityLabel ?? describeChart(marks, a11ySeries.map((s) => (s.summary ? s.summary.name : s.name))),
    summary: summarize(a11ySeries, slots),
    xAxis: {
      title: accessorName(input.x as Accessor<T, unknown>, 'X'),
      kind: band !== undefined ? 'category' : 'number',
      min: band !== undefined ? 0 : (xScale?.domain[0] ?? 0),
      max: band !== undefined ? Math.max(0, slots.length - 1) : (xScale?.domain[1] ?? 1),
      categories: band !== undefined ? slots.map((i) => formatXDefault(rawX[i])) : undefined,
    },
    yAxis: { title: a11ySeries[0]?.name ?? 'Value', min: yState.scale.domain[0], max: yState.scale.domain[1] },
    series: a11ySeries.map((s) => ({ name: s.name, x: geometry.push(a11yX), y: geometry.push(slots.map((i) => s.value(i))) })),
    valueCount: slots.length,
  }
  // Spoken values are formatted on demand: formatting every slot on every scene costs more than
  // building the scene for a chart that updates each frame.
  const spokenValue = (slot: number) => {
    const i = slots[slot]
    if (i === undefined) return ''
    const only = slotSeries === undefined ? undefined : series[slotSeries[slot] ?? 0]
    const parts = a11ySeries.filter((s) => only === undefined || s === only).map((s) => `${s.name} ${s.format(s.value(i))}`)
    return `${formatXDefault(rawX[i])}: ${parts.join(', ')}`
  }

  // Smallest window: `minPoints` data points.
  const distinct = band !== undefined ? band.domain.length : n
  const minSpan = Math.min(1, Math.max(0.0005, (zoom?.minPoints ?? 4) / Math.max(1, distinct - 1)))
  const scene: Scene = {
    version: 1,
    insets: input.insets,
    axes,
    layers,
    interaction,
    animation: input.animation ?? defaultAnimation,
    accessibility,
    viewport:
      zoom === undefined
        ? undefined
        : {
            axis: horizontal ? 'y' : 'x',
            start: horizontal ? 1 - vEnd : vStart,
            end: horizontal ? 1 - vStart : vEnd,
            scrollable: zoom.scroll,
            zoomable: zoom.pinch,
            doubleTapReset: zoom.doubleTapReset,
            minSpan,
            revision: input.viewport?.revision ?? 0,
          },
    rtl: input.rtl === true,
    fontScaling: input.fontScaling !== false,
  }

  const legend: LegendItem[] = []
  input.marks.forEach((mark, index) => {
    if (mark.type !== 'line' && mark.type !== 'area' && mark.type !== 'bar' && mark.type !== 'scatter') return
    const props = mark.props as { name?: string; y: Accessor<T, unknown> }
    legend.push({ key: index, name: props.name ?? accessorName(props.y, `Series ${legend.length + 1}`), color: markColor.get(index) ?? 0, hidden: isHidden(mark, index) })
  })

  const end = (slot: number): RangeEnd<T> => {
    const index = slots[slot] ?? 0
    return { index, datum: data[index] as T, x: rawX[index] ?? '', xLabel: formatXDefault(rawX[index]) }
  }

  return {
    scene,
    geometry: geometry.values,
    slots,
    slotOf: (index) => slotIndex.get(index) ?? -1,
    spokenValue,
    legend,
    memory,
    describeRange(a, b) {
      const start = end(Math.min(a, b))
      const stop = end(Math.max(a, b))
      const values: RangeValue[] = []
      for (const s of selectable) {
        if (s.summary === false) continue
        const from = s.value(start.index)
        const to = s.value(stop.index)
        if (!Number.isFinite(from) || !Number.isFinite(to)) continue
        const change = to - from
        const changeRatio = from === 0 ? Number.NaN : change / Math.abs(from)
        const sign = change > 0 ? '+' : ''
        const percent = Number.isFinite(changeRatio) ? ` (${formatNumber(changeRatio * 100, { precision: 1, suffix: '%', signed: true })})` : ''
        values.push({ name: s.summary ? s.summary.name : s.name, color: s.color, from, to, change, changeRatio, formatted: `${sign}${s.format(change)}${percent}` })
      }
      return {
        start,
        end: stop,
        values,
        content: { title: input.formatX === undefined ? rangeTitle(start.xLabel, stop.xLabel) : `${start.xLabel} – ${stop.xLabel}`, rows: values.map((v) => ({ color: v.color, name: v.name, value: v.formatted })) },
      }
    },
    describe(slot) {
      const index = slots[slot] ?? 0
      const x = rawX[index] ?? ''
      const xLabel = formatXDefault(rawX[index])
      const only = slotSeries === undefined ? undefined : series[slotSeries[slot] ?? 0]
      const values = selectable
        .filter((s) => (only === undefined || s === only) && Number.isFinite(s.value(index)))
        .map((s) => ({ name: s.name, value: s.value(index), formatted: s.format(s.value(index)), color: s.color }))
      const rows = values.map((v) => ({ color: v.color, name: v.name, value: v.formatted }))
      return { index, datum: data[index] as T, x, xLabel, values, content: { title: xLabel, rows } }
    },
  }

  function toPlot(c: number, v: number): [number, number] {
    return horizontal ? [v, 1 - c] : [c, v]
  }

  function categoryPosition(x: XValue): number {
    if (band !== undefined) {
      const key = isDate(x) ? String(x.getTime()) : String(x)
      return band.center(key)
    }
    return xScale?.normalize(xToNumber(x)) ?? Number.NaN
  }
}

function valueAxisFallback<T>(input: CartesianInput<T>, count: number): ValueAxisState {
  const domain = continuousDomain(0, 1, { min: input.yDomain?.min as number | undefined, max: input.yDomain?.max as number | undefined }, count)
  const scale = linearScale(domain)
  return { scale, ticks: scale.ticks(count), step: scale.tickStep(count), base: 0 }
}

/** Labels powers of ten as 1, 10, 100, 1K… and leaves other log ticks unlabeled. */
function logLabel(value: number): string {
  const exponent = Math.log10(value)
  if (Math.abs(exponent - Math.round(exponent)) > 1e-9) return ''
  return defaultValueFormat(value)
}

function describeChart<T>(marks: readonly MarkDescriptor<T>[], names: string[]): string {
  const kinds = new Set(marks.filter((m) => m.type !== 'referenceLine' && m.type !== 'referenceArea').map((m) => m.type))
  const kind = kinds.size === 1 ? [...kinds][0] : 'combined'
  const noun = kind === 'candlestick' ? 'Candlestick chart' : kind === 'scatter' ? 'Scatter plot' : kind === 'combined' ? 'Chart' : `${kind![0]!.toUpperCase()}${kind!.slice(1)} chart`
  return names.length > 0 ? `${noun}: ${names.join(', ')}` : noun
}

function summarize<T>(series: Series<T>[], slots: number[]): string | undefined {
  if (slots.length === 0) return 'No data'
  const parts: string[] = []
  for (const s of series.slice(0, 3)) {
    let min = Infinity
    let max = -Infinity
    let first = Number.NaN
    let last = Number.NaN
    const range = s.summary || undefined
    for (const i of slots) {
      const v = s.value(i)
      if (!Number.isFinite(v)) continue
      if (Number.isNaN(first)) first = v
      last = v
      const lo = range ? range.low(i) : v
      const hi = range ? range.high(i) : v
      if (lo < min) min = lo
      if (hi > max) max = hi
    }
    if (!Number.isFinite(min)) continue
    const trend = last > first ? 'rises' : last < first ? 'falls' : 'stays flat'
    const name = range ? range.name : s.name
    parts.push(`${name} ${trend} from ${s.format(first)} to ${s.format(last)}, between ${s.format(min)} and ${s.format(max)}`)
  }
  return parts.length > 0 ? `${parts.join('. ')}.` : undefined
}

/** Interleaves equally long channels: [a0, b0, a1, b1, …]. */
function interleave(...channels: readonly (readonly number[])[]): number[] {
  const n = channels[0]?.length ?? 0
  const out = new Array<number>(n * channels.length)
  for (let i = 0; i < n; i++) for (let c = 0; c < channels.length; c++) out[i * channels.length + c] = channels[c]![i] as number
  return out
}

/** Channel `c` of interleaved values. */
function channel(values: readonly number[], stride: number, c: number): number[] {
  const out = new Array<number>(Math.floor(values.length / stride))
  for (let i = 0; i < out.length; i++) out[i] = values[i * stride + c] as number
  return out
}

/** "Dec 6, 2026, 2:00 AM – 7:00 PM": the second end drops the date the two ends share. */
function rangeTitle(a: string, b: string): string {
  const pa = a.split(', ')
  const pb = b.split(', ')
  if (pa.length === 3 && pb.length === 3 && pa[0] === pb[0] && pa[1] === pb[1]) return `${a} – ${pb[2]}`
  return `${a} – ${b}`
}

/** First index whose value is >= `x` (> `x` when `after`), in an ascending array. */
function lowerBound(sorted: readonly number[], x: number, after = false): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const v = sorted[mid] as number
    if (v < x || (after && v === x)) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Union of two index lists that are each ordered along x, ordered along x. */
function mergeByX(a: readonly number[], b: readonly number[], cs: readonly number[]): readonly number[] {
  if (a === b) return a
  const out: number[] = []
  let i = 0
  let j = 0
  const before = (p: number, q: number) => {
    const cp = cs[p] as number
    const cq = cs[q] as number
    return cp < cq || (cp === cq && p < q) || (cp !== cp && cq !== cq && p < q) || (cq !== cq && cp === cp)
  }
  while (i < a.length || j < b.length) {
    const p = a[i]
    const q = b[j]
    let next: number
    if (q === undefined || (p !== undefined && p !== q && before(p, q))) {
      next = p as number
      i++
    } else if (p === undefined || p !== q) {
      next = q
      j++
    } else {
      next = p
      i++
      j++
    }
    if (out[out.length - 1] !== next) out.push(next)
  }
  return out
}
