// The scene that JavaScript sends to the native chart view. `docs/scene-format.md` describes it for
// native implementers; these types are the source of truth.

/** A `0xRRGGBBAA` color as returned by the renderer's `processColor`. */
export type SceneColor = number

/** `[offset, length]` into the scene's geometry array. */
export type Range = [offset: number, length: number]

export interface Stroke {
  color: SceneColor
  /** Paints the stroke with a gradient instead of `color` (threshold lines). */
  gradient?: { from: [number, number]; to: [number, number]; stops: [number, SceneColor][] }
  width: number
  dash?: number[]
  cap?: 'butt' | 'round' | 'square'
  join?: 'miter' | 'round' | 'bevel'
}

export type Fill =
  | { type: 'solid'; color: SceneColor }
  /**
   * A linear gradient between two points in the layer's space (normalized plot space, y up).
   * `stops` are `[offset 0..1, color]` pairs.
   */
  | { type: 'linear'; from: [number, number]; to: [number, number]; stops: [number, SceneColor][] }

export interface Font {
  size: number
  weight: 'regular' | 'medium' | 'semibold' | 'bold'
  color: SceneColor
  /** Monospaced digits so values do not jitter while scrubbing. */
  tabular?: boolean
}

export interface AxisSpec {
  position: 'left' | 'right' | 'bottom' | 'top'
  /** Tick positions along the axis, normalized 0..1. */
  ticks: Range
  /** One label per tick. An empty label draws the tick and grid line without text. */
  labels: string[]
  font: Font
  /** Space between the plot (or tick) and the labels. */
  labelGap: number
  line?: Stroke
  grid?: Stroke
  tickLength?: number
  tickStroke?: Stroke
  /** Hide labels that would overlap a neighbour instead of drawing them on top of each other. */
  hideOverlapping: boolean
  /** Minimum space between two labels. */
  minLabelGap: number
  /** Fixed thickness of the axis gutter. Measured from the labels when absent. */
  size?: number
  /** Draw labels inside the plot without reserving a gutter. */
  inside?: boolean
  title?: { text: string; font: Font }
}

interface LayerBase {
  /** Stable id: native animates a layer from the drawn layer with the same id. */
  id: string
  /** Clip to the plot rectangle. */
  clip: boolean
  opacity?: number
  /**
   * `plot`: normalized plot space. `square`: a 0..1 square centered in the plot, for pies and
   * radar charts that must stay round.
   */
  space: 'plot' | 'square'
}

export interface PathLayer extends LayerBase {
  kind: 'path'
  /** Packed path commands, see `path.ts`. */
  d: Range
  /** Where to animate from. Same command sequence as `d`. */
  from?: Range
  /** Animate from `from` even when the drawn layer could animate itself (data changed identity). */
  morph?: boolean
  stroke?: Stroke
  fill?: Fill
}

export interface RectsLayer extends LayerBase {
  kind: 'rects'
  /** Four numbers per bar: position, thickness, base and end along the value axis. */
  r: Range
  from?: Range
  morph?: boolean
  /** Bars grow along x (horizontal bars) instead of y. */
  horizontal: boolean
  fill: Fill
  /** One color per bar, overriding `fill`. */
  colors?: Range
  /** Corner radius of the end away from the base. */
  radius: number
  /** Round the base end too. */
  radiusBase?: boolean
  /** Minimum drawn length in points, so zero-length bars that exist (doji candles) stay visible. */
  minLength?: number
  stroke?: Stroke
}

export interface PointsLayer extends LayerBase {
  kind: 'points'
  /** Two numbers per point. */
  p: Range
  from?: Range
  morph?: boolean
  radius: number
  /** One radius per point (bubbles), overriding `radius`. */
  sizes?: Range
  color: SceneColor
  colors?: Range
  stroke?: Stroke
  shape: 'circle' | 'square' | 'diamond' | 'triangle'
}

export interface SegmentsLayer extends LayerBase {
  kind: 'segments'
  /** Four numbers per segment: x1 y1 x2 y2. */
  s: Range
  from?: Range
  morph?: boolean
  stroke: Stroke
  colors?: Range
}

export interface LabelItem {
  x: number
  y: number
  text: string
  dx?: number
  dy?: number
  align?: 'start' | 'center' | 'end'
  baseline?: 'top' | 'middle' | 'bottom'
  font: Font
  background?: SceneColor
  padding?: number
  radius?: number
}

export interface LabelsLayer extends LayerBase {
  kind: 'labels'
  items: LabelItem[]
  /** Move labels back inside the view when they would be cut off. */
  keepInside?: boolean
}

export type Layer = PathLayer | RectsLayer | PointsLayer | SegmentsLayer | LabelsLayer

export interface SelectionMarker {
  /** One normalized value per datum along the value axis. NaN hides the marker for that datum. */
  values: Range
  color: SceneColor
  radius: number
  ringColor: SceneColor
  ringWidth: number
}

export interface InteractionSpec {
  /**
   * `x`: snap to the datum nearest along x (vertical crosshair). `y`: along y (horizontal bars).
   * `xy`: nearest point in 2D (scatter). `sector`: the slice under the finger (pie). `none`: off.
   */
  mode: 'none' | 'x' | 'y' | 'xy' | 'sector'
  /** Datum positions along the snapping axis, normalized. Sorted ascending for `x` and `y`. */
  positions?: Range
  /** For `xy`: the other coordinate of each datum. */
  positions2?: Range
  /**
   * `immediate`: selection starts at touch down (charts not in a scroll view).
   * `pan`: starts once the finger moves along the chart's axis, so vertical scrolling still works.
   * `longPress`: starts after a press of `longPressMs`.
   */
  activation: 'immediate' | 'pan' | 'longPress'
  longPressMs: number
  crosshair?: { x?: Stroke; y?: Stroke }
  /** A band behind the selected category (bar charts): thickness in normalized units. */
  band?: { thickness: number; color: SceneColor }
  /** Style of the callout JavaScript fills with `setCallout`. */
  callout?: CalloutStyle
  markers: SelectionMarker[]
  haptics: boolean
  /** Keep the selection after the finger lifts, until the next touch. */
  persist: boolean
  /** Two-finger range selection. */
  range: boolean
  /** Maximum distance in points from a datum for `xy` mode. */
  maxDistance?: number
  sector?: {
    /** Start and end angle (radians, clockwise from 12 o'clock) of each slice. */
    angles: Range
    /** Radii as fractions of the square's half size. */
    inner: number
    outer: number
  }
  /** A band drawn over the selected range while range selection is active. */
  rangeFill?: SceneColor
}

export interface CalloutStyle {
  background: SceneColor
  titleColor: SceneColor
  textColor: SceneColor
  secondaryColor: SceneColor
  fontSize: number
  radius: number
  /** `top`: pinned above the plot, following the selection horizontally. `point`: next to the point. */
  placement: 'top' | 'point'
}

/** What the callout shows, set by JavaScript after each selection change. */
export interface CalloutContent {
  title: string
  rows: { color: SceneColor; name: string; value: string }[]
}

export interface AnimationSpec {
  /** Milliseconds. 0 turns animation off. */
  duration: number
  easing: 'linear' | 'easeOut' | 'easeInOut' | 'spring'
  /** Damping ratio for `spring`, 0..1. */
  damping?: number
}

export interface AccessibilitySeries {
  name: string
  /** X values (numbers) or indices into `categories`. */
  x: Range
  y: Range
}

export interface AccessibilitySpec {
  label: string
  summary?: string
  xAxis: { title: string; kind: 'number' | 'category'; min: number; max: number; categories?: string[] }
  yAxis: { title: string; min: number; max: number }
  series: AccessibilitySeries[]
  /**
   * Number of slots VoiceOver/TalkBack can step through. The spoken value of the selected slot
   * comes from `setAccessibilityValue`, so scenes do not format a string per datum.
   */
  valueCount?: number
}

export interface ViewportSpec {
  /**
   * The plot axis the viewport runs along: `x` for vertical charts, `y` for horizontal ones. Layers,
   * category ticks and selection positions are in full-domain coordinates; native maps the window
   * [start, end] of that axis onto the plot.
   */
  axis: 'x' | 'y'
  /** Visible part of the normalized axis. */
  start: number
  end: number
  /** Drag to scroll when zoomed in. */
  scrollable: boolean
  /** Pinch to zoom. */
  zoomable: boolean
  /** Double tap to zoom out. */
  doubleTapReset: boolean
  /** Smallest visible span when zooming. */
  minSpan: number
  /**
   * Changes when JavaScript moves the window (first scene, a new `viewport` prop, a reset). Native
   * owns the window while the user zooms and scrolls, and adopts `start`/`end` only when the
   * revision changes; scenes that echo what native reported keep the revision.
   */
  revision: number
}

export interface Scene {
  version: 1
  /** Space between the view edges and the content: top, right, bottom, left. */
  insets: [number, number, number, number]
  plotBackground?: SceneColor
  axes: AxisSpec[]
  layers: Layer[]
  interaction: InteractionSpec
  animation: AnimationSpec
  accessibility?: AccessibilitySpec
  viewport?: ViewportSpec
  /** Mirror x for right-to-left layouts. */
  rtl: boolean
  /**
   * Scale text with the system text size (iOS Dynamic Type, Android font scale), up to twice the
   * given size. Absent means true.
   */
  fontScaling?: boolean
}

/** Collects numeric arrays into one geometry array and hands out ranges. */
export class GeometryBuffer {
  readonly values: number[] = []

  push(data: ArrayLike<number>): Range {
    const offset = this.values.length
    for (let i = 0; i < data.length; i++) {
      const value = data[i] as number
      // JSON-free transport still needs plain doubles; keep NaN (native treats it as missing).
      this.values.push(value)
    }
    return [offset, data.length]
  }
}
