import { Children, Fragment, isValidElement, type ReactNode } from 'react'
import type {
  AreaMarkProps,
  BarMarkProps,
  CandlestickMarkProps,
  LineMarkProps,
  MarkDescriptor,
  ReferenceAreaProps,
  ReferenceLineProps,
  ScatterMarkProps,
} from './chart/types'

// Marks render nothing. The chart reads their props and draws them in one native view.

type MarkType = MarkDescriptor<unknown>['type']
type MarkComponent<P> = ((props: P) => null) & { readonly chartMark: MarkType }
/**
 * Series marks are generic over the datum type. JSX cannot infer it from the chart, so it defaults
 * to `any`; give it to check field names against the data: `<Line<Price> y="close" />`.
 */
type Generic<F> = F & { readonly chartMark: MarkType }

function mark<P>(type: MarkType, name: string): MarkComponent<P> {
  const component = (() => null) as unknown as MarkComponent<P> & { displayName: string }
  Object.defineProperty(component, 'chartMark', { value: type })
  component.displayName = name
  return component
}

/** A line through the values of `y`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Line = mark('line', 'Line') as unknown as Generic<<T = any>(props: LineMarkProps<T>) => null>
/** A filled area under `y`, or between `y0` and `y`. Areas with the same `stack` are stacked. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Area = mark('area', 'Area') as unknown as Generic<<T = any>(props: AreaMarkProps<T>) => null>
/** Bars. Bars with the same `stack` are stacked; other bar series are grouped side by side. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Bar = mark('bar', 'Bar') as unknown as Generic<<T = any>(props: BarMarkProps<T>) => null>
/** Points, or bubbles when `size` reads a field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Scatter = mark('scatter', 'Scatter') as unknown as Generic<<T = any>(props: ScatterMarkProps<T>) => null>
/** Open–high–low–close candles. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Candlestick = mark('candlestick', 'Candlestick') as unknown as Generic<<T = any>(props: CandlestickMarkProps<T>) => null>
/** A horizontal line at a value (`y`) or a vertical line at an x value (`x`). */
export const ReferenceLine = mark<ReferenceLineProps>('referenceLine', 'ReferenceLine')
/** A shaded band between values or x positions. */
export const ReferenceArea = mark<ReferenceAreaProps>('referenceArea', 'ReferenceArea')

/** Reads marks from children, through fragments and arrays, in order. */
export function collectMarks<T>(children: ReactNode): MarkDescriptor<T>[] {
  const marks: MarkDescriptor<T>[] = []
  const visit = (node: ReactNode) => {
    Children.forEach(node, (child) => {
      if (!isValidElement(child)) return
      if (child.type === Fragment) {
        visit((child.props as { children?: ReactNode }).children)
        return
      }
      const type = (child.type as { chartMark?: MarkType }).chartMark
      if (type !== undefined) marks.push({ type, props: child.props } as MarkDescriptor<T>)
    })
  }
  visit(children)
  return marks
}
