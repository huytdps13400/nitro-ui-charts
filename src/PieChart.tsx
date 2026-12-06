import { useCallback, useState, type Ref } from 'react'
import { useColorScheme, View, type ColorValue, type SharedViewProps } from 'nitro-ui-renderer'
import { buildPie } from './chart/pie'
import { resolveTheme, type ChartTheme } from './chart/theme'
import type { Accessor, ValueFormatter } from './chart/types'
import { animationSpec, defaultLayout, interactionOptions, type SelectionOptions } from './CartesianChart'
import { flatDeps } from './chart/deps'
import { Legend } from './Legend'
import type { AnimationSpec } from './core/scene'
import { NativeChartViewHost } from './NativeChartViewHost'
import { resolveColor, useChartView, type ChartRef } from './useChartView'

export interface PieSelection<T> {
  index: number
  datum: T
  label: string
  value: number
  /** Share of the total, 0..1. */
  fraction: number
}

export interface PieChartProps<T> extends Omit<SharedViewProps, 'children'> {
  data: readonly T[]
  value: Accessor<T, number>
  label: Accessor<T, string>
  colors?: (datum: T, index: number) => ColorValue | undefined
  /** Inner radius as a fraction of the outer radius. 0 draws a pie; 0.6 a donut. */
  innerRadius?: number
  /** Gap between slices in points. */
  gap?: number
  /** Degrees clockwise from 12 o'clock. Use -90 and 90 for a half donut. */
  startAngle?: number
  endAngle?: number
  /** Largest slice first. Defaults to false (data order). */
  sort?: boolean
  /** Percentages on slices of at least `minFraction` of the total. */
  sliceLabels?: boolean | { minFraction?: number; format?: (fraction: number, value: number) => string; color?: ColorValue }
  format?: ValueFormatter
  theme?: Partial<ChartTheme>
  colorScheme?: 'light' | 'dark'
  selection?: boolean | SelectionOptions
  onSelect?: (selection: PieSelection<T> | null) => void
  animation?: false | Partial<AnimationSpec>
  insets?: [number, number, number, number]
  accessibilityLabel?: string
  /** Scale slice labels and the callout with the system text size, up to twice. Default true. */
  allowFontScaling?: boolean
  /** A legend of the slices. Tapping an entry hides or shows its slice. */
  legend?: boolean | 'top' | 'bottom'
  ref?: Ref<ChartRef>
}

const pieInsets: [number, number, number, number] = [4, 4, 4, 4]

/** A pie, donut or half-donut chart. Tap or drag over a slice to select it. */
export function PieChart<T>(props: PieChartProps<T>) {
  const {
    ref,
    data,
    value,
    label,
    colors,
    innerRadius = 0,
    gap = 0,
    startAngle = 0,
    endAngle = 360,
    sort = false,
    sliceLabels = false,
    format,
    theme: themeOverrides,
    colorScheme,
    selection,
    onSelect,
    animation,
    insets = pieInsets,
    allowFontScaling = true,
    accessibilityLabel,
    legend,
    layout,
    ...viewProps
  } = props
  const appScheme = useColorScheme()
  const scheme = colorScheme ?? appScheme
  const options = typeof selection === 'object' ? selection : {}
  // Slices are tapped, not scrubbed: a tap selects a slice and keeps it until the next tap.
  const base = interactionOptions(selection)
  const interaction = { ...base, activation: options.activation ?? ('longPress' as const), persist: options.persist ?? true }
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set())
  const toggle = useCallback((key: number) => {
    setHidden((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }, [])
  const { nativeRef, built } = useChartView({
    ref,
    deps: flatDeps([
      data,
      value,
      label,
      colors,
      innerRadius,
      gap,
      startAngle,
      endAngle,
      sort,
      sliceLabels,
      format,
      scheme,
      themeOverrides,
      selection,
      animation,
      insets,
      allowFontScaling,
      accessibilityLabel,
      hidden,
    ]),
    build: (plot, enter) =>
      buildPie<T>({
        data,
        value,
        label,
        colors,
        innerRadius,
        gap,
        startAngle,
        endAngle,
        sort,
        sliceLabels: sliceLabels === false ? false : { minFraction: 0.06, ...(typeof sliceLabels === 'object' ? sliceLabels : {}) },
        format,
        theme: resolveTheme(scheme, themeOverrides),
        color: resolveColor,
        insets,
        fontScaling: allowFontScaling,
        interaction: { ...interaction, callout: interaction.callout === false ? false : 'point' },
        animation: animationSpec(animation),
        enter: enter && animation !== false,
        accessibilityLabel,
        plot: plot === undefined ? undefined : { width: plot.plotWidth, height: plot.plotHeight },
        hidden,
      }),
    onSlot: (b, slot) => {
      const d = b.describe(slot)
      onSelect?.({ index: d.index, datum: d.datum, label: d.label, value: d.value, fraction: d.fraction })
      return d.content
    },
    onClear: () => onSelect?.(null),
    calloutEnabled: interaction.callout !== false,
  })
  if (legend === undefined || legend === false) {
    return <NativeChartViewHost ref={nativeRef} layout={defaultLayout(layout)} {...viewProps} />
  }
  const theme = resolveTheme(scheme, themeOverrides)
  const legendView = <Legend items={built.legend} textColor={theme.labelColor} fontSize={theme.labelSize + 1} onToggle={toggle} />
  const bottom = legend !== 'top'
  return (
    <View layout={{ ...defaultLayout(layout), flexDirection: 'column', rowGap: 8 }}>
      {bottom ? null : legendView}
      <NativeChartViewHost ref={nativeRef} layout={{ flexGrow: 1, flexShrink: 1 }} {...viewProps} />
      {bottom ? legendView : null}
    </View>
  )
}
