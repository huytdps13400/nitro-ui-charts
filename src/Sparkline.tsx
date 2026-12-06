import { useMemo } from 'react'
import type { ColorValue, SharedViewProps } from 'nitro-ui-renderer'
import { CartesianChart } from './CartesianChart'
import type { CurveType } from './core/curves'
import { Area, Line, ReferenceLine } from './marks'

export interface SparklineProps extends Omit<SharedViewProps, 'children'> {
  /** Values in order. Non-finite values leave gaps. */
  data: readonly number[]
  color?: ColorValue
  /** Fill under the line with a fading gradient. */
  area?: boolean
  curve?: CurveType
  width?: number
  /** A dashed line at this value, such as the previous close. */
  baseline?: number
  /** Scrubbing with a callout. Off by default for inline sparklines. */
  interactive?: boolean
  animation?: boolean
  /** Scale the callout text with the system text size. Default true. */
  allowFontScaling?: boolean
  accessibilityLabel?: string
}

interface Point {
  i: number
  v: number
}

/** A small line chart without axes or axis gutters (2 pt insets), for list rows and summary cards. */
export function Sparkline({ data, accessibilityLabel = 'Sparkline', color, area = false, curve = 'monotone', width = 1.5, baseline, interactive = false, animation = true, allowFontScaling = true, layout, ...viewProps }: SparklineProps) {
  // Kept while `data` is the same array, so a parent re-render does not rebuild the chart.
  const points: Point[] = useMemo(() => data.map((v, i) => ({ i, v })), [data])
  return (
    <CartesianChart<Point>
      data={points}
      x="i"
      xScale="linear"
      xAxis={{ hidden: true }}
      yAxis={{ hidden: true }}
      yDomain={{ nice: false, zero: false, padding: 0.08 }}
      insets={[2, 2, 2, 2]}
      accessibilityLabel={accessibilityLabel}
      selection={interactive ? { activation: 'pan' } : false}
      animation={animation ? undefined : false}
      allowFontScaling={allowFontScaling}
      layout={{ height: 40, ...layout }}
      {...viewProps}
    >
      {area ? <Area y="v" name="Value" color={color} curve={curve} line={{ width }} /> : <Line y="v" name="Value" color={color} curve={curve} width={width} />}
      {baseline !== undefined ? <ReferenceLine y={baseline} width={1} dash={[2, 3]} /> : null}
    </CartesianChart>
  )
}
