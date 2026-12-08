import { Android, iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'

export * from '#nitro/NativeChartView'

/**
 * The native chart surface. This is the internal surface; the React components in `src/` are the
 * public API and build the scene this view draws.
 *
 * Contract for implementations:
 * - JavaScript runs on the main/UI thread. `setScene`, callbacks and every setter run there
 *   synchronously. Never hop threads.
 * - The scene is a JSON document (`docs/scene-format.md`) whose numeric arrays live in `geometry`.
 *   A range `[offset, length]` in the JSON indexes that array. `geometry` is a plain number array,
 *   not an `ArrayBuffer`: with nitro-ui-renderer 0.4.0 an `ArrayBuffer` in a view spec makes the
 *   generated Swift header redefine the renderer's `ArrayBuffer` traits. JavaScript decimates
 *   series to the plot's pixel width, so the array stays small.
 * - Geometry is in normalized plot space: x grows to the right and y grows upwards, both from 0 to 1
 *   across the plot rectangle. Sizes that are not data (stroke widths, radii, fonts, offsets) are in
 *   points (iOS) or density-independent pixels (Android).
 * - Native measures axis labels, lays out the plot rectangle, draws, animates between scenes, and
 *   runs the touch interaction (scrubbing, haptics) without calling JavaScript per frame. It reports
 *   only discrete changes: a new plot rectangle, a new selected index, a new viewport.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridNativeChartView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridNativeChartView' } })
export declare class NativeChartView extends View {
  public constructor()

  /** Replaces the scene. Animates from the drawn scene when the scene asks for it. */
  setScene(scene: string, geometry: number[]): void

  /**
   * Called after layout when the plot rectangle changes, in view coordinates. JavaScript uses the
   * size to choose tick counts and to decimate large series to the pixels that exist.
   */
  onPlotLayout:
    | ((width: number, height: number, plotX: number, plotY: number, plotWidth: number, plotHeight: number) => void)
    | undefined

  /**
   * Called when the selection changes (a touch, an accessibility step or `select`), with the
   * selection slot (`interaction.positions` order, not a data index) and the point it snapped to in
   * view coordinates. `index` is -1 when the selection ends.
   */
  onSelectionChange: ((index: number, x: number, y: number) => void) | undefined

  /** Called when a two-finger range selection changes, with two slots. Both are -1 when it ends. */
  onRangeSelectionChange: ((startIndex: number, endIndex: number) => void) | undefined

  /**
   * Called when the user pans or zooms a scrollable chart, with the visible window of the
   * normalized x domain, and when a window JavaScript set had to be clamped. Fires only when the
   * window changed, once per touch move or animation frame.
   */
  onViewportChange: ((start: number, end: number) => void) | undefined

  /**
   * Lays the current scene out in the view's current frame and returns
   * `[width, height, plotX, plotY, plotWidth, plotHeight]`, synchronously. NitroUI applies frames
   * before layout effects run, so JavaScript calls it from `useLayoutEffect` and renders the scene
   * for the real plot size before the first frame is drawn. Empty when the view has no size yet.
   */
  measure(): number[]

  /** Selects a slot from code, as if the user scrubbed to it. -1 (or a slot outside the scene) clears it. */
  select(index: number): void

  /**
   * Sets the callout of the current selection: a JSON `CalloutContent`, or an empty string to hide
   * it. JavaScript calls it from `onSelectionChange`, synchronously, so the callout updates in the
   * same frame as the selection.
   */
  setCallout(content: string): void

  /**
   * Sets what VoiceOver/TalkBack says for the selected slot, or an empty string when nothing is
   * selected. JavaScript calls it from `onSelectionChange`, synchronously, and again when a new
   * scene changes the selected datum's value, so scenes never carry a string per datum.
   */
  setAccessibilityValue(value: string): void
}
