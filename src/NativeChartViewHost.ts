import { registerView, viewPropsSetters, type SharedViewProps } from 'nitro-ui-renderer'
import { NativeChartView } from './specs/NativeChartView.nitro'

export type NativeChartProps = SharedViewProps

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    NitroChartView: { view: NativeChartView; props: NativeChartProps }
  }
}

export const NativeChartViewHost = registerView('NitroChartView', () => new NativeChartView(), {
  ...viewPropsSetters,
})
