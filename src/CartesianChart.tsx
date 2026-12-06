import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useColorScheme, View, type SharedViewProps } from 'nitro-ui-renderer'
import { buildCartesian, type InteractionOptions } from './chart/cartesian'
import { flatDeps } from './chart/deps'
import { resolveTheme, type ChartTheme } from './chart/theme'
import type {
  Accessor,
  AxisProps,
  ChartRangeSelection,
  ChartSelection,
  DomainProps,
  ScaleType,
  Viewport,
  XValue,
  ZoomOptions,
} from './chart/types'
import type { AnimationSpec } from './core/scene'
import { Legend } from './Legend'
import { collectMarks } from './marks'
import { NativeChartViewHost } from './NativeChartViewHost'
import { resolveColor, useChartView, type ChartRef } from './useChartView'

export interface SelectionOptions {
  /**
   * When scrubbing starts. `pan` (default) starts on a horizontal drag or a short press, so the
   * chart works inside a vertical scroll view. `immediate` starts on touch down. `longPress` needs
   * a press first.
   */
  activation?: 'pan' | 'immediate' | 'longPress'
  /** A selection tick on each new datum. Defaults to true. */
  haptics?: boolean
  /** Keep the selection after the finger lifts; a tap selects too. Defaults to false. */
  persist?: boolean
  /** The built-in callout: `top` (default), `point`, or `false` to draw your own from `onSelect`. */
  callout?: boolean | 'top' | 'point'
  /**
   * Two fingers select a range and the callout shows each series' change across it. Off by
   * default; not available together with pinch zoom (two fingers zoom then).
   */
  range?: boolean
}

export interface CartesianChartProps<T> extends Omit<SharedViewProps, 'children'> {
  data: readonly T[]
  /** The x value of a datum: numbers, `Date`s (time axis) or strings (categories). */
  x: Accessor<T, XValue>
  /** Defaults from the data: strings and bar charts use `band`, dates `time`, numbers `linear`. */
  xScale?: ScaleType
  yScale?: 'linear' | 'log'
  /** `horizontal` puts categories on the left and values along the bottom (horizontal bars). */
  orientation?: 'vertical' | 'horizontal'
  xAxis?: AxisProps
  yAxis?: AxisProps
  /** A second value axis on the right, used by marks with `axis="y2"`. */
  y2Axis?: AxisProps
  xDomain?: DomainProps
  yDomain?: DomainProps
  y2Domain?: DomainProps
  /** Space between bands as a fraction of the band, 0..1. */
  bandPadding?: number
  /** Overrides of the light or dark theme. */
  theme?: Partial<ChartTheme>
  /** Forces a color scheme instead of following the app's. */
  colorScheme?: 'light' | 'dark'
  /** Scrubbing. `false` turns it off. */
  selection?: boolean | SelectionOptions
  /** Called when the selected datum changes, and with `null` when the selection ends. */
  onSelect?: (selection: ChartSelection<T> | null) => void
  /** Called when a two-finger range selection changes, and with `null` when it ends. */
  onRangeSelect?: (range: ChartRangeSelection<T> | null) => void
  /**
   * Pinch to zoom along the x axis, drag to scroll once zoomed, double tap to zoom out. The value
   * axis fits the visible data. Native runs the gestures; JavaScript only sees the new window.
   */
  zoom?: boolean | (ZoomOptions & { initial?: Viewport })
  /**
   * The visible window, as fractions of the x domain (needs `zoom`). A new value moves the chart
   * there; passing back what `onViewportChange` reported does not interrupt the gesture.
   */
  viewport?: Viewport
  /** Called when the user zooms or scrolls. */
  onViewportChange?: (viewport: Viewport) => void
  /** A legend of the series. Tapping an entry hides or shows its series. */
  legend?: boolean | 'top' | 'bottom'
  /** Transitions between data. `false` turns them off. */
  animation?: false | Partial<AnimationSpec>
  /** Space around the chart: top, right, bottom, left. */
  insets?: [number, number, number, number]
  /** Formats x values in the callout and for VoiceOver. */
  formatX?: (x: XValue) => string
  locale?: string
  /** Lay the chart out right to left: the category axis starts on the right. */
  rtl?: boolean
  /**
   * Scale axis labels, value labels and the callout with the system text size (iOS Dynamic Type,
   * Android font size), up to twice their size. Default true.
   */
  allowFontScaling?: boolean
  accessibilityLabel?: string
  ref?: Ref<ChartRef>
  /** Marks: `Line`, `Area`, `Bar`, `Scatter`, `Candlestick`, `ReferenceLine`, `ReferenceArea`. */
  children?: ReactNode
}

const defaultInsets: [number, number, number, number] = [8, 4, 0, 0]

export function interactionOptions(selection: boolean | SelectionOptions | undefined): InteractionOptions {
  const options = typeof selection === 'object' ? selection : {}
  return {
    enabled: selection !== false,
    activation: options.activation,
    haptics: options.haptics ?? true,
    persist: options.persist,
    callout: options.callout ?? 'top',
    range: options.range ?? false,
  }
}

export function zoomOptions(zoom: CartesianChartProps<unknown>['zoom']): Required<ZoomOptions> | undefined {
  if (zoom === undefined || zoom === false) return undefined
  const o = zoom === true ? {} : zoom
  return {
    pinch: o.pinch ?? true,
    scroll: o.scroll ?? true,
    doubleTapReset: o.doubleTapReset ?? true,
    minPoints: o.minPoints ?? 4,
    autoScaleY: o.autoScaleY ?? true,
  }
}

export function animationSpec(animation: false | Partial<AnimationSpec> | undefined): AnimationSpec {
  if (animation === false) return { duration: 0, easing: 'linear' }
  return { duration: animation?.duration ?? 450, easing: animation?.easing ?? 'spring', damping: animation?.damping ?? 0.9 }
}

export function defaultLayout(layout: SharedViewProps['layout']): SharedViewProps['layout'] {
  if (layout?.height !== undefined || layout?.flex !== undefined || layout?.aspectRatio !== undefined || layout?.flexGrow !== undefined) return layout
  return { height: 220, ...layout }
}

/**
 * A chart with x and y axes. Put marks inside it:
 *
 * ```tsx
 * <CartesianChart data={prices} x="date" layout={{ height: 240 }}>
 *   <Area y="close" />
 *   <ReferenceLine y={100} label="Target" />
 * </CartesianChart>
 * ```
 */
export function CartesianChart<T>(props: CartesianChartProps<T>) {
  const {
    ref,
    data,
    x,
    xScale,
    yScale,
    orientation = 'vertical',
    xAxis,
    yAxis,
    y2Axis,
    xDomain,
    yDomain,
    y2Domain,
    bandPadding,
    theme: themeOverrides,
    colorScheme,
    selection,
    onSelect,
    onRangeSelect,
    zoom,
    viewport: viewportProp,
    onViewportChange,
    legend,
    animation,
    insets = defaultInsets,
    formatX,
    locale,
    rtl,
    allowFontScaling = true,
    accessibilityLabel,
    children,
    layout,
    ...viewProps
  } = props
  const appScheme = useColorScheme()
  const scheme = colorScheme ?? appScheme
  const interaction = interactionOptions(selection)
  const zoomSpec = zoomOptions(zoom)
  const marks = collectMarks<T>(children)
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set())
  const toggle = useCallback((key: number) => {
    setHidden((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }, [])

  // The visible window. `revision` changes when JavaScript moves it; native keeps the window the
  // user zoomed to and only reports it.
  const initial = typeof zoom === 'object' ? zoom.initial : undefined
  const [viewport, setViewport] = useState(() => ({
    start: viewportProp?.start ?? initial?.start ?? 0,
    end: viewportProp?.end ?? initial?.end ?? 1,
    revision: 0,
  }))
  const lastProp = useRef(viewportProp)
  useLayoutEffect(() => {
    const previous = lastProp.current
    lastProp.current = viewportProp
    if (viewportProp === undefined || (previous?.start === viewportProp.start && previous?.end === viewportProp.end)) return
    // A prop that echoes what the user just did (`onViewportChange` → state → `viewport`) is not a
    // move: a new revision would make native fight the gesture.
    setViewport((v) => (v.start === viewportProp.start && v.end === viewportProp.end ? v : { start: viewportProp.start, end: viewportProp.end, revision: v.revision + 1 }))
  }, [viewportProp?.start, viewportProp?.end])
  const builtViewport = useRef(viewport)

  const horizontal = orientation === 'horizontal'
  const { nativeRef, built } = useChartView({
    ref,
    deps: flatDeps([
      data,
      x,
      xScale,
      yScale,
      orientation,
      xAxis,
      yAxis,
      y2Axis,
      xDomain,
      yDomain,
      y2Domain,
      bandPadding,
      scheme,
      themeOverrides,
      selection,
      animation,
      insets,
      formatX,
      locale,
      rtl,
      allowFontScaling,
      accessibilityLabel,
      hidden,
      zoom,
      viewport,
      marks.length,
      ...marks.flatMap((m) => [m.type, ...flatDeps([m.props])]),
    ]),
    build: (plot, enter, previous) => {
      // A window the user scrolled draws at once; data changes and resets animate.
      const scrolled = builtViewport.current !== viewport && builtViewport.current.revision === viewport.revision
      builtViewport.current = viewport
      return buildCartesian<T>({
        data,
        x,
        xScale,
        yScale,
        marks,
        orientation,
        xAxis,
        yAxis,
        y2Axis,
        xDomain,
        yDomain,
        y2Domain,
        bandPadding,
        theme: resolveTheme(scheme, themeOverrides),
        color: resolveColor,
        plot: plot === undefined ? { width: 320, height: 180 } : { width: plot.plotWidth, height: plot.plotHeight },
        insets,
        interaction,
        animation: scrolled ? { duration: 0, easing: 'linear' } : animationSpec(animation),
        enter: enter && animation !== false,
        locale,
        rtl,
        fontScaling: allowFontScaling,
        formatX,
        accessibilityLabel,
        viewport: zoomSpec === undefined ? undefined : { ...viewport, zoom: zoomSpec },
        previous: animation === false ? undefined : previous,
        hiddenMarks: hidden,
      })
    },
    onSlot: (b, slot, px, py) => {
      const described = b.describe(slot)
      onSelect?.({
        index: described.index,
        datum: described.datum,
        x: described.x,
        xLabel: described.xLabel,
        values: described.values,
        position: { x: px, y: py },
      })
      return described.content
    },
    onClear: () => onSelect?.(null),
    onRange: (b, start, end) => {
      if (start < 0) {
        onRangeSelect?.(null)
        return undefined
      }
      const described = b.describeRange(start, end)
      onRangeSelect?.({ start: described.start, end: described.end, values: described.values })
      return described.content
    },
    onViewport: (start, end) => {
      // Native reports along its axis; a horizontal chart's x domain runs top to bottom.
      const next = horizontal ? { start: 1 - end, end: 1 - start } : { start, end }
      setViewport((v) => (v.start === next.start && v.end === next.end ? v : { ...next, revision: v.revision }))
      onViewportChange?.(next)
    },
    onResetZoom: () => setViewport((v) => ({ start: 0, end: 1, revision: v.revision + 1 })),
    calloutEnabled: interaction.callout !== false,
  })

  if (legend === undefined || legend === false) {
    return <NativeChartViewHost ref={nativeRef} layout={defaultLayout(layout)} {...viewProps} />
  }
  const theme = resolveTheme(scheme, themeOverrides)
  const legendView = <Legend items={built.legend} textColor={theme.labelColor} fontSize={theme.labelSize + 1} onToggle={toggle} />
  const bottom = legend === 'bottom'
  return (
    <View layout={{ ...defaultLayout(layout), flexDirection: 'column', rowGap: 8 }}>
      {bottom ? null : legendView}
      <NativeChartViewHost ref={nativeRef} layout={{ flexGrow: 1, flexShrink: 1 }} {...viewProps} />
      {bottom ? legendView : null}
    </View>
  )
}
