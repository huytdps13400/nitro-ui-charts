package com.margelo.nitro.charts

import android.graphics.Paint
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.Typeface
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** A text paint for a scene font. Sizes are in sp, like NitroUI's `Text`: they follow the system font size. */
// Layouts run on every scroll and pinch frame: paints and label widths are kept between them.
// Main thread only. Shared paints are never changed after they are made.
private val paints = HashMap<String, Paint>()
private val widths = HashMap<Paint, HashMap<String, Float>>()

/** A paint for `font`, shared between layouts and frames. Do not modify it. */
internal fun textPaint(font: ChartFont, density: Float, fontScale: Float = 1f): Paint {
  val key = "${font.size}|${font.weight}|${font.color}|${font.tabular}|$density|$fontScale"
  paints[key]?.let { return it }
  if (paints.size > 64) {
    paints.clear()
    widths.clear()
  }
  return makeTextPaint(font, density, fontScale).also { paints[key] = it }
}

/** The width of `text` in `paint` (a shared text paint), measured once. */
internal fun textWidth(paint: Paint, text: String): Float {
  val perPaint = widths.getOrPut(paint) { HashMap() }
  perPaint[text]?.let { return it }
  if (perPaint.size > 1024) perPaint.clear()
  return paint.measureText(text).also { perPaint[text] = it }
}

private fun makeTextPaint(font: ChartFont, density: Float, fontScale: Float): Paint {
  val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  paint.textSize = font.size.toFloat() * density * fontScale
  paint.color = font.color
  val weight = when (font.weight) {
    "medium" -> 500
    "semibold" -> 600
    "bold" -> 700
    else -> 400
  }
  paint.typeface = if (android.os.Build.VERSION.SDK_INT >= 28) Typeface.create(Typeface.DEFAULT, weight, false) else if (weight >= 600) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
  if (font.tabular) paint.fontFeatureSettings = "tnum"
  return paint
}

internal class ChartPlacedLabel(val text: String, val paint: Paint, val frame: RectF)

internal class ChartAxisLayout(val axis: ChartAxis, val tickPositions: FloatArray, val labels: List<ChartPlacedLabel>, val title: ChartPlacedLabel?)

/** Plot rectangle and axis layout in pixels. Computed once per scene and size. */
/** The visible part of the plot along one axis, as normalized full-domain coordinates. */
internal data class ChartWindow(val axis: String, val start: Double, val end: Double) {
  val span get() = max(1e-9, end - start)

  companion object {
    val full = ChartWindow("x", 0.0, 1.0)
  }
}

/** A scene's measured labels and plot rectangle in a view of a given size. */
internal class ChartMeasure(
  val bounds: RectF,
  val content: RectF,
  val plot: RectF,
  val rtl: Boolean,
  val density: Float,
  val fontScale: Float,
  val axes: List<Axis>,
) {
  class Axis(val axis: ChartAxis, val ticks: DoubleArray, val paint: Paint, val widths: FloatArray, val height: Float, val titlePaint: Paint?) {
    val titleHeight: Float get() = titlePaint?.fontMetrics?.let { ceil(it.descent - it.ascent) } ?: 0f
  }
}

internal class ChartLayout(
  val bounds: RectF,
  val plot: RectF,
  val axes: List<ChartAxisLayout>,
  val rtl: Boolean,
  val density: Float,
  val window: ChartWindow = ChartWindow.full,
  val fontScale: Float = 1f,
) {
  /** Whether part of the plot is scrolled out of view. */
  val isZoomed get() = window.span < 0.9999

  val square: RectF
    get() {
      val side = min(plot.width(), plot.height())
      return RectF(plot.centerX() - side / 2, plot.centerY() - side / 2, plot.centerX() + side / 2, plot.centerY() + side / 2)
    }

  fun rect(space: String) = if (space == "square") square else plot

  // Plot-space geometry is in full-domain coordinates; the window maps onto the plot.
  fun x(x: Double, rect: RectF = plot): Float {
    val v = if (isZoomed && rect === plot && window.axis != "y") (x - window.start) / window.span else x
    return rect.left + (if (rtl) 1 - v else v).toFloat() * rect.width()
  }

  fun y(y: Double, rect: RectF = plot): Float {
    val v = if (isZoomed && rect === plot && window.axis == "y") (y - window.start) / window.span else y
    return rect.bottom - v.toFloat() * rect.height()
  }

  fun point(x: Double, y: Double, rect: RectF) = PointF(x(x, rect), y(y, rect))

  /** Normalized plot x of a view x, in full-domain coordinates. */
  fun normalizedX(px: Float): Double {
    if (plot.width() <= 0) return 0.0
    val raw = ((px - plot.left) / plot.width()).toDouble()
    val v = if (rtl) 1 - raw else raw
    return if (isZoomed && window.axis != "y") window.start + v * window.span else v
  }

  /** Normalized plot y of a view y, in full-domain coordinates. */
  fun normalizedY(py: Float): Double {
    if (plot.height() <= 0) return 0.0
    val v = ((plot.bottom - py) / plot.height()).toDouble()
    return if (isZoomed && window.axis == "y") window.start + v * window.span else v
  }

  /** Fraction 0..1 of the plot along the window's axis at a view point (not full-domain). */
  fun windowFraction(px: Float, py: Float): Double {
    if (window.axis == "y") return if (plot.height() <= 0) 0.0 else ((plot.bottom - py) / plot.height()).toDouble()
    if (plot.width() <= 0) return 0.0
    val raw = ((px - plot.left) / plot.width()).toDouble()
    return if (rtl) 1 - raw else raw
  }

  companion object {
    fun make(
      scene: ChartScene,
      geometry: DoubleArray,
      width: Float,
      height: Float,
      density: Float,
      window: ChartWindow = ChartWindow.full,
      fontScale: Float = 1f,
    ): ChartLayout = place(measure(scene, geometry, width, height, density, fontScale), window)

    /**
     * Measures every label and sizes the axis gutters: the costly half of a layout, which does not
     * depend on the visible window. Scrolling and zooming only [place] the measured scene again.
     */
    fun measure(scene: ChartScene, geometry: DoubleArray, width: Float, height: Float, density: Float, fontScale: Float): ChartMeasure {
      val bounds = RectF(0f, 0f, width, height)
      val inset = FloatArray(4) { (scene.insets.getOrNull(it) ?: 0.0).toFloat() * density }
      val content = RectF(inset[3], inset[0], max(inset[3], width - inset[1]), max(inset[0], height - inset[2]))

      val measured = scene.axes.map { axis ->
        val paint = textPaint(axis.font, density, fontScale)
        val fm = paint.fontMetrics
        val titlePaint = if (axis.title.isNullOrEmpty()) null else textPaint(axis.titleFont ?: axis.font, density, fontScale)
        ChartMeasure.Axis(axis, axis.ticks.values(geometry), paint, FloatArray(axis.labels.size) { ceil(textWidth(paint, axis.labels[it])) }, ceil(fm.descent - fm.ascent), titlePaint)
      }
      val gutters = mutableMapOf("left" to 0f, "right" to 0f, "top" to 0f, "bottom" to 0f)
      for (m in measured) {
        if (m.axis.inside) continue
        val hasLabels = m.axis.labels.any { it.isNotEmpty() }
        val extent = if (m.axis.isVertical) (m.widths.maxOrNull() ?: 0f) else m.height
        val titleExtent = if (m.titlePaint != null) m.titleHeight + 4 * density else 0f
        val size = m.axis.size?.let { it.toFloat() * density }
          ?: ((if (hasLabels) extent + m.axis.labelGap.toFloat() * density else 0f) + m.axis.tickLength.toFloat() * density + titleExtent)
        gutters[m.axis.position] = max(gutters[m.axis.position] ?: 0f, size)
      }
      val half = measured.filter { it.axis.isVertical && !it.axis.inside }.maxOfOrNull { it.height / 2 } ?: 0f
      val top = max(gutters["top"]!!, max(0f, half - inset[0]))
      val bottom = max(gutters["bottom"]!!, max(0f, half - inset[2]))
      val plot = RectF(
        content.left + gutters["left"]!!,
        content.top + top,
        max(content.left + gutters["left"]!!, content.right - gutters["right"]!!),
        max(content.top + top, content.bottom - bottom),
      )
      return ChartMeasure(bounds, content, plot, scene.rtl, density, fontScale, measured)
    }

    /** Places measured labels and ticks for a visible window. */
    fun place(measure: ChartMeasure, window: ChartWindow): ChartLayout {
      val bounds = measure.bounds
      val content = measure.content
      val plot = measure.plot
      val density = measure.density
      val partial = ChartLayout(bounds, plot, emptyList(), measure.rtl, density, window)
      val axes = measure.axes.map { m ->
        val axis = m.axis
        val positions = FloatArray(m.ticks.size) { if (axis.isVertical) partial.y(m.ticks[it]) else partial.x(m.ticks[it]) }
        // Ticks scrolled out of the plot are not drawn. Labels are thinned over all ticks first,
        // so the kept ones do not change while scrolling.
        val inPlot = BooleanArray(positions.size) { true }
        if (partial.isZoomed && axis.isVertical == (window.axis == "y")) {
          val lo = (if (axis.isVertical) plot.top else plot.left) - 0.5f
          val hi = (if (axis.isVertical) plot.bottom else plot.right) + 0.5f
          for (i in positions.indices) inPlot[i] = positions[i] in lo..hi
        }
        val gap = (axis.labelGap + axis.tickLength).toFloat() * density
        val frames = ArrayList<RectF>()
        for (i in 0 until min(axis.labels.size, positions.size)) {
          val w = m.widths[i]
          val h = m.height
          val p = positions[i]
          val f = when (axis.position) {
            "left" -> if (axis.inside) RectF(plot.left + gap, p - h - 1, plot.left + gap + w, p - 1) else RectF(plot.left - gap - w, p - h / 2, plot.left - gap, p + h / 2)
            "right" -> if (axis.inside) RectF(plot.right - gap - w, p - h - 1, plot.right - gap, p - 1) else RectF(plot.right + gap, p - h / 2, plot.right + gap + w, p + h / 2)
            "top" -> RectF(p - w / 2, plot.top - gap - h, p + w / 2, plot.top - gap)
            else -> if (axis.inside) RectF(p - w / 2, plot.bottom - gap - h, p + w / 2, plot.bottom - gap) else RectF(p - w / 2, plot.bottom + gap, p + w / 2, plot.bottom + gap + h)
          }
          if (!inPlot[i]) {
            frames.add(f)
            continue
          }
          if (f.left < bounds.left) f.offset(bounds.left - f.left, 0f)
          if (f.right > bounds.right) f.offset(bounds.right - f.right, 0f)
          if (f.top < bounds.top) f.offset(0f, bounds.top - f.top)
          if (f.bottom > bounds.bottom) f.offset(0f, bounds.bottom - f.bottom)
          frames.add(f)
        }
        val visible = if (axis.hideOverlapping) visibleLabels(frames, axis.labels, axis.isVertical, axis.minLabelGap.toFloat() * density) else frames.indices.toList()
        val title = m.titlePaint?.let { paint ->
          val text = axis.title ?: ""
          val w = ceil(textWidth(paint, text))
          val h = m.titleHeight
          val frame = when (axis.position) {
            // Vertical titles are drawn rotated: the frame is the rotated box.
            "left" -> RectF(content.left, plot.centerY() - w / 2, content.left + h, plot.centerY() + w / 2)
            "right" -> RectF(content.right - h, plot.centerY() - w / 2, content.right, plot.centerY() + w / 2)
            "top" -> RectF(plot.centerX() - w / 2, content.top, plot.centerX() + w / 2, content.top + h)
            else -> RectF(plot.centerX() - w / 2, content.bottom - h, plot.centerX() + w / 2, content.bottom)
          }
          ChartPlacedLabel(text, paint, frame)
        }
        val kept = positions.indices.filter { inPlot[it] }
        ChartAxisLayout(axis, FloatArray(kept.size) { positions[kept[it]] }, visible.filter { inPlot[it] }.map { ChartPlacedLabel(axis.labels[it], m.paint, frames[it]) }, title)
      }
      return ChartLayout(bounds, plot, axes, measure.rtl, density, window, measure.fontScale)
    }

    /** Every k-th label for the smallest k at which none overlap, so kept labels stay evenly spaced. */
    private fun visibleLabels(frames: List<RectF>, texts: List<String>, vertical: Boolean, gap: Float): List<Int> {
      val candidates = frames.indices.filter { texts[it].isNotEmpty() }
      if (candidates.size <= 1) return candidates
      for (stride in 1..candidates.size) {
        val kept = candidates.filterIndexed { index, _ -> index % stride == 0 }
        val fits = kept.zipWithNext().all { (a, b) ->
          val f = frames[a]
          val s = frames[b]
          val separation = if (vertical) max(s.top - f.bottom, f.top - s.bottom) else max(s.left - f.right, f.left - s.right)
          separation >= gap
        }
        if (fits) return kept
      }
      return listOf(candidates.first())
    }
  }
}
