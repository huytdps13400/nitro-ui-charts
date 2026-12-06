import type { ColorValue } from 'nitro-ui-renderer'
import type { CurveType } from '../core/curves'
import type { StackOffset } from '../core/stack'

/** A field of the datum, or a function that reads a value from it. */
export type Accessor<T, V> = (T extends object ? { [K in keyof T]: T[K] extends V | null | undefined ? K : never }[keyof T] : never) | ((datum: T, index: number) => V | null | undefined)

export type XValue = number | string | Date

export type ScaleType = 'linear' | 'log' | 'time' | 'band'

export interface StrokeStyle {
  color?: ColorValue
  width?: number
  dash?: number[]
}

export interface GradientFill {
  /** Colors from the top of the area (or the end of a bar) to its base. */
  colors: ColorValue[]
  /** Offsets 0..1 of `colors`. Evenly spaced when left out. */
  positions?: number[]
}

export type FillStyle = ColorValue | GradientFill

/** How a value is drawn as text in tooltips, labels and accessibility. */
export type ValueFormatter = (value: number) => string

interface SeriesMarkBase<T> {
  /** Name in tooltips, legends and accessibility. Defaults to the `y` field name. */
  name?: string
  /** The value axis this series uses. */
  axis?: 'y' | 'y2'
  color?: ColorValue
  /** Formats values of this series in tooltips and accessibility. */
  format?: ValueFormatter
  /** Hide the series without removing it (legends toggle this). */
  hidden?: boolean
  /** Leave the series out of selection: no marker, no callout row, not in `onSelect`. */
  excludeFromSelection?: boolean
  /** @internal */
  readonly __datum?: T
}

export interface LineMarkProps<T> extends SeriesMarkBase<T> {
  y: Accessor<T, number>
  width?: number
  curve?: CurveType
  dash?: number[]
  /** Draw across missing values instead of breaking the line. */
  connectGaps?: boolean
  /** Draw a dot on every datum. */
  points?: boolean | { radius?: number; color?: ColorValue }
  /** Color segments above and below a threshold differently. */
  threshold?: { value: number; above?: ColorValue; below?: ColorValue }
}

export interface AreaMarkProps<T> extends SeriesMarkBase<T> {
  y: Accessor<T, number>
  /** Lower edge for a range (band) area. Defaults to zero, or the series below when stacked. */
  y0?: Accessor<T, number> | number
  fill?: FillStyle
  /** Opacity of the default gradient fill. */
  fillOpacity?: number
  /** Draw the top edge as a line. */
  line?: boolean | StrokeStyle
  curve?: CurveType
  connectGaps?: boolean
  /** Areas with the same stack id are stacked. */
  stack?: string
  stackOffset?: StackOffset
}

export interface BarMarkProps<T> extends SeriesMarkBase<T> {
  y: Accessor<T, number>
  /** Per-bar color. */
  colors?: (datum: T, index: number) => ColorValue | undefined
  fill?: FillStyle
  /** Bars with the same stack id are stacked; bars without one are grouped side by side. */
  stack?: string
  stackOffset?: StackOffset
  /** Corner radius of the bar end. */
  radius?: number
  /** Thickness as a fraction of the space available to the bar, 0..1. */
  thickness?: number
  /** Value labels. `true` uses the series formatter. */
  labels?: boolean | { format?: ValueFormatter; position?: 'end' | 'inside'; color?: ColorValue }
  /** The value bars grow from. Defaults to 0. */
  base?: number
}

export interface ScatterMarkProps<T> extends SeriesMarkBase<T> {
  y: Accessor<T, number>
  /** Radius in points, or a field mapped to radii between `sizeRange`. */
  size?: number | Accessor<T, number>
  sizeRange?: [number, number]
  shape?: 'circle' | 'square' | 'diamond' | 'triangle'
  colors?: (datum: T, index: number) => ColorValue | undefined
  opacity?: number
}

export interface CandlestickMarkProps<T> extends SeriesMarkBase<T> {
  open: Accessor<T, number>
  high: Accessor<T, number>
  low: Accessor<T, number>
  close: Accessor<T, number>
  upColor?: ColorValue
  downColor?: ColorValue
  /** Body thickness as a fraction of the space between candles. */
  thickness?: number
  wickWidth?: number
  /** Draw OHLC ticks instead of filled bodies. */
  ohlc?: boolean
}

export interface ReferenceLineProps {
  /** A horizontal line at this value of the value axis. */
  y?: number
  /** A vertical line at this x value. */
  x?: XValue
  axis?: 'y' | 'y2'
  color?: ColorValue
  width?: number
  dash?: number[]
  label?: string
  labelPosition?: 'start' | 'end'
  /** Extend the domain so the line is visible. Defaults to true. */
  extendDomain?: boolean
}

export interface ReferenceAreaProps {
  y1?: number
  y2?: number
  x1?: XValue
  x2?: XValue
  axis?: 'y' | 'y2'
  color?: ColorValue
  opacity?: number
  label?: string
}

export type MarkDescriptor<T> =
  | { type: 'line'; props: LineMarkProps<T> }
  | { type: 'area'; props: AreaMarkProps<T> }
  | { type: 'bar'; props: BarMarkProps<T> }
  | { type: 'scatter'; props: ScatterMarkProps<T> }
  | { type: 'candlestick'; props: CandlestickMarkProps<T> }
  | { type: 'referenceLine'; props: ReferenceLineProps }
  | { type: 'referenceArea'; props: ReferenceAreaProps }

export interface AxisProps {
  /** Hide the whole axis (labels, line and grid). */
  hidden?: boolean
  position?: 'left' | 'right' | 'bottom' | 'top'
  /** About how many ticks. Chosen from the plot size when left out. */
  tickCount?: number
  /** Exact tick values. */
  tickValues?: (number | Date | string)[]
  /** Label text for a tick. */
  format?: (value: number | string, index: number, ticks: readonly (number | string)[]) => string
  grid?: boolean | StrokeStyle
  line?: boolean | StrokeStyle
  ticks?: boolean
  labelColor?: ColorValue
  labelSize?: number
  /** Draw labels inside the plot without reserving space (sparkline style). */
  inside?: boolean
  title?: string
  /** Space between labels and the plot. */
  labelGap?: number
  /** Fixed gutter size. */
  size?: number
}

export interface DomainProps {
  min?: number | Date
  max?: number | Date
  /** Include zero. Value axes: defaults to true for bars and areas. X axis: defaults to false. */
  zero?: boolean
  /**
   * Round the domain to tick values. Value axes: defaults to true except for time scales. X axis:
   * defaults to false (lines run edge to edge), true for charts with only scatter marks.
   */
  nice?: boolean
  /** Extra space at both ends, as a fraction of the span. */
  padding?: number
}

export interface SelectionValue {
  name: string
  value: number
  formatted: string
  color: number
}

export interface ChartSelection<T> {
  index: number
  datum: T
  /** The raw x value (a Date for time scales). */
  x: XValue
  xLabel: string
  values: SelectionValue[]
  /** The snapped point in the chart's coordinates. */
  position: { x: number; y: number }
}

/** A two-finger range selection: the first and last selected datum and each series' change. */
export interface ChartRangeSelection<T> {
  start: { index: number; datum: T; x: XValue; xLabel: string }
  end: { index: number; datum: T; x: XValue; xLabel: string }
  values: RangeValue[]
}

export interface RangeValue {
  name: string
  color: number
  from: number
  to: number
  change: number
  /** Relative change, `change / |from|`; NaN when `from` is 0. */
  changeRatio: number
  /** Formatted change, such as "+12.30 (+4.1%)". */
  formatted: string
}

export interface ZoomOptions {
  /** Pinch to zoom along the x axis. Defaults to true. */
  pinch?: boolean
  /** Drag to scroll once zoomed in; scrubbing then starts with a long press. Defaults to true. */
  scroll?: boolean
  /** Double tap to zoom back out. Defaults to true. */
  doubleTapReset?: boolean
  /** The fewest data points a zoomed window shows. Defaults to 4. */
  minPoints?: number
  /** Fit the value axis to the visible data while zoomed. Defaults to true. */
  autoScaleY?: boolean
}

/** The visible part of the x domain, as fractions 0..1 of the full domain. */
export interface Viewport {
  start: number
  end: number
}

export interface LegendItem {
  /** Index of the mark among the chart's children (or of the slice). */
  key: number
  name: string
  color: number
  hidden: boolean
}

export interface PlotLayout {
  width: number
  height: number
  plotX: number
  plotY: number
  plotWidth: number
  plotHeight: number
}
