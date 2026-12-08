package com.margelo.nitro.charts

import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.ErrorSource
import com.margelo.nitro.core.GlobalErrorHandler
import com.margelo.nitro.core.callSync
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

/**
 * The native chart surface. JavaScript computes the scene; this view lays out axes, draws,
 * animates and handles touches. See `src/specs/NativeChartView.nitro.ts` for the contract.
 */
class HybridNativeChartView
private constructor(
  private val chartView: ChartContainerView,
  override val nativeState: ViewState,
) : HybridNativeChartViewSpec(), NativeView, ViewOperations by nativeState {
  override var onPlotLayout: Callback<(width: Double, height: Double, plotX: Double, plotY: Double, plotWidth: Double, plotHeight: Double) -> Unit>? = null
    set(value) {
      field = value
      // A layout that happened before JavaScript listened would otherwise be lost.
      if (value != null) chartView.post { chartView.reportPlot() }
    }
  override var onSelectionChange: Callback<(index: Double, x: Double, y: Double) -> Unit>? = null
  override var onRangeSelectionChange: Callback<(startIndex: Double, endIndex: Double) -> Unit>? = null
  override var onViewportChange: Callback<(start: Double, end: Double) -> Unit>? = null

  init {
    nativeState.bind(this)
    chartView.onPlotLayout = { width, height, plot ->
      emit { onPlotLayout?.callSync(width.toDouble(), height.toDouble(), plot.left.toDouble(), plot.top.toDouble(), plot.width().toDouble(), plot.height().toDouble()) }
    }
    // Synchronous, so JavaScript can answer with `setCallout` before the next frame.
    chartView.onSelectionChange = { slot, point ->
      emit { onSelectionChange?.callSync(slot.toDouble(), point.x.toDouble(), point.y.toDouble()) }
    }
    chartView.onRangeSelectionChange = { start, end ->
      emit { onRangeSelectionChange?.callSync(start.toDouble(), end.toDouble()) }
    }
    chartView.onViewportChange = { start, end ->
      emit { onViewportChange?.callSync(start, end) }
    }
  }

  override fun measure(): DoubleArray {
    val (width, height, plot) = chartView.measure() ?: return DoubleArray(0)
    return doubleArrayOf(width.toDouble(), height.toDouble(), plot.left.toDouble(), plot.top.toDouble(), plot.width().toDouble(), plot.height().toDouble())
  }

  override fun dispose() {
    chartView.teardown()
    super.dispose()
  }

  /** Calls JavaScript; a view outliving its runtime (a reload) stays silent instead of crashing. */
  private inline fun emit(call: () -> Unit) {
    try {
      call()
    } catch (error: Throwable) {
      // After a reload or while the Activity is away there is no runtime to call: stay silent.
      val message = error.message ?: ""
      if (message.contains("has already been destroyed") || message.contains("detached from its runtime")) return
      GlobalErrorHandler.reportError(ErrorSource.UI_CALLBACK, error)
    }
  }

  override fun afterUpdate() {
    nativeState.afterUpdate()
  }

  override fun setScene(scene: String, geometry: DoubleArray) {
    val parsed = try {
      ChartScene.parse(scene)
    } catch (error: Exception) {
      throw IllegalArgumentException("nitro-ui-charts: invalid scene: ${error.message}", error)
    }
    chartView.setScene(parsed, geometry)
  }

  override fun select(index: Double) {
    chartView.select(if (index.isFinite()) index.toInt() else -1)
  }

  override fun setCallout(content: String) {
    chartView.setCallout(ChartCallout.parse(content))
  }

  override fun setAccessibilityValue(value: String) {
    chartView.setAccessibilityValue(value.ifEmpty { null })
  }

  companion object : HybridNativeChartViewSpec.Companion {
    override fun constructor(): HybridNativeChartView {
      val view = ChartContainerView(AndroidHost.context)
      return HybridNativeChartView(view, ViewState(view))
    }
  }
}
