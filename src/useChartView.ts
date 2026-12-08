import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { processColor, type ColorValue } from 'nitro-ui-renderer'
import type { CalloutContent, Scene } from './core/scene'
import type { NativeChartView } from './specs/NativeChartView.nitro'
import type { PlotLayout } from './chart/types'
import type { MorphMemory } from './chart/morph'

export interface ChartRef {
  /** Selects the datum at `index` (an index into `data`), or clears the selection with `null`. */
  select(index: number | null): void
  /** Zooms back out to the whole x domain. Charts without `zoom` ignore it. */
  resetZoom(): void
}

export interface BuiltScene {
  scene: Scene
  geometry: number[]
  /** Datum index of each selection slot. */
  slots: readonly number[]
  slotOf(index: number): number
  /** What VoiceOver/TalkBack says for a slot. Called only for the selected slot. */
  spokenValue(slot: number): string
  /** What the scene draws, so the next scene can morph when items appear or disappear. */
  memory?: MorphMemory
}

/** Resolves colors, falling back to a neutral gray (and a warning) for invalid values. */
export function resolveColor(value: ColorValue): number {
  try {
    return processColor(value)
  } catch {
    console.warn(`nitro-ui-charts: invalid color ${JSON.stringify(value)}`)
    return 0x888888ff
  }
}

export interface ChartViewOptions<B extends BuiltScene> {
  ref: Ref<ChartRef> | undefined
  /**
   * Everything `build` reads besides its arguments. The scene is rebuilt only when one of them
   * changes (compared with `Object.is`) or the plot size changes, so a parent that re-renders on
   * every scrub step does not rebuild the chart.
   */
  deps: readonly unknown[]
  build(plot: PlotLayout | undefined, enter: boolean, previous: MorphMemory | undefined): B
  /** A new selected slot: returns the callout content. */
  onSlot(built: B, slot: number, x: number, y: number): CalloutContent | undefined
  onClear(): void
  /** A two-finger range: returns the callout content. `start` is -1 when the range ends. */
  onRange?(built: B, start: number, end: number): CalloutContent | undefined
  /** The user zoomed or scrolled. */
  onViewport?(start: number, end: number): void
  onResetZoom?(): void
  calloutEnabled: boolean
}

/**
 * Connects a built scene to the native view: sends it when it changes, measures the plot before
 * the first frame, and turns native selection slots and ranges into callouts and user callbacks.
 */
export function useChartView<B extends BuiltScene>(options: ChartViewOptions<B>) {
  const nativeRef = useRef<NativeChartView>(null)
  const [plot, setPlot] = useState<PlotLayout | undefined>(undefined)
  const sent = useRef<{ json: string; geometry: number[]; memory: MorphMemory | undefined } | undefined>(undefined)
  const memo = useRef<{ plot: PlotLayout | undefined; deps: readonly unknown[]; built: B } | undefined>(undefined)
  const selected = useRef(-1)
  /** Datum and touch point of the selection, kept across scenes that renumber the slots. */
  const selectedDatum = useRef(-1)
  const selectedAt = useRef<[number, number]>([0, 0])
  const ranged = useRef<[number, number] | undefined>(undefined)

  let built: B
  const cached = memo.current
  if (cached !== undefined && cached.plot === plot && sameDeps(cached.deps, options.deps)) {
    built = cached.built
  } else {
    const enter = sent.current === undefined
    built = options.build(plot, enter, enter ? undefined : sent.current?.memory)
    memo.current = { plot, deps: options.deps, built }
  }
  const latest = useRef({ built, options })
  latest.current = { built, options }

  const updatePlot = (width: number, height: number, plotX: number, plotY: number, plotWidth: number, plotHeight: number) => {
    setPlot((current) => {
      if (
        current !== undefined &&
        Math.abs(current.plotWidth - plotWidth) < 1 &&
        Math.abs(current.plotHeight - plotHeight) < 1 &&
        Math.abs(current.width - width) < 1 &&
        Math.abs(current.height - height) < 1
      ) {
        return current
      }
      return { width, height, plotX, plotY, plotWidth, plotHeight }
    })
  }

  useLayoutEffect(() => {
    const view = nativeRef.current
    if (view === null) return
    const previous = sent.current
    let changed = false
    if (previous === undefined || previous.geometry !== built.geometry) {
      const json = JSON.stringify(built.scene)
      if (previous === undefined || previous.json !== json || !sameNumbers(previous.geometry, built.geometry)) {
        sent.current = { json, geometry: built.geometry, memory: built.memory }
        view.setScene(json, built.geometry)
        changed = true
        // A new scene can renumber, move or remove the selected datum: follow the datum.
        if (selected.current >= 0) {
          const slot = selectedDatum.current < 0 ? -1 : built.slotOf(selectedDatum.current)
          if (slot !== selected.current) view.select(slot)
          else deliver(view, slot, selectedAt.current[0], selectedAt.current[1])
        }
        if (ranged.current !== undefined) deliverRange(view, ranged.current[0], ranged.current[1])
      } else {
        sent.current = { ...previous, geometry: built.geometry }
      }
    }
    // NitroUI sets native frames before layout effects run: measure now, and a state update here
    // re-renders for the real plot size before anything is drawn. Later resizes come through
    // `onPlotLayout`.
    if (changed || plot === undefined) {
      const m = view.measure()
      if (m.length === 6) updatePlot(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!)
    }
  })

  const deliver = (view: NativeChartView, slot: number, x = 0, y = 0) => {
    const { built: current, options: o } = latest.current
    // Before the callbacks: native reads it once `onSelectionChange` returns.
    view.setAccessibilityValue(slot < 0 ? '' : current.spokenValue(slot))
    if (slot < 0) {
      if (o.calloutEnabled) view.setCallout('')
      o.onClear()
      return
    }
    const content = o.onSlot(current, slot, x, y)
    if (o.calloutEnabled) view.setCallout(content === undefined ? '' : JSON.stringify(content))
  }

  const deliverRange = (view: NativeChartView, start: number, end: number) => {
    const { built: current, options: o } = latest.current
    const content = o.onRange?.(current, start, end)
    if (o.calloutEnabled) view.setCallout(content === undefined || start < 0 ? '' : JSON.stringify(content))
  }

  useLayoutEffect(() => {
    const view = nativeRef.current
    if (view === null) return
    view.onPlotLayout = updatePlot
    // Native calls these synchronously; `setCallout` lands in the same frame. State updates made by
    // user callbacks here render later (NitroUI flushes them on a timer task).
    view.onSelectionChange = (slot, x, y) => {
      selected.current = slot
      selectedDatum.current = slot < 0 ? -1 : (latest.current.built.slots[slot] ?? -1)
      selectedAt.current = [x, y]
      deliver(view, slot, x, y)
    }
    view.onRangeSelectionChange = (start, end) => {
      ranged.current = start < 0 ? undefined : [start, end]
      deliverRange(view, start, end)
    }
    view.onViewportChange = (start, end) => latest.current.options.onViewport?.(start, end)
    return () => {
      view.onPlotLayout = undefined
      view.onSelectionChange = undefined
      view.onRangeSelectionChange = undefined
      view.onViewportChange = undefined
    }
  }, [])

  useImperativeHandle(
    options.ref,
    () => ({
      select(index) {
        const view = nativeRef.current
        if (view === null) return
        view.select(index === null ? -1 : latest.current.built.slotOf(index))
      },
      resetZoom() {
        latest.current.options.onResetZoom?.()
      },
    }),
    [],
  )

  return { nativeRef, plot, built }
}

function sameDeps(a: readonly unknown[], b: readonly unknown[]) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

function sameNumbers(a: readonly number[], b: readonly number[]) {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number
    const y = b[i] as number
    if (x !== y && !(Number.isNaN(x) && Number.isNaN(y))) return false
  }
  return true
}
