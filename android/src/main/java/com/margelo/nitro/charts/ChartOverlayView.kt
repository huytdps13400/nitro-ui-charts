package com.margelo.nitro.charts

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.view.View
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** Draws the selection above the chart. Mirrors `ios/ChartOverlayView.swift`. */
internal class ChartOverlayView(context: Context) : View(context) {
  var layout: ChartLayout? = null
  var scene: ChartScene = ChartScene.empty
  var geometry = DoubleArray(0)
  var slot = -1
  /** The two ends of a two-finger range selection, as slots. */
  var range: Pair<Int, Int>? = null
  var callout: ChartCallout? = null
  var sliceColors: List<Int> = emptyList()

  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  private val interaction get() = scene.interaction

  fun position(slot: Int): Double? = interaction.positions?.at(geometry, slot)

  fun markerPoints(slot: Int): List<Pair<PointF, ChartMarker>> {
    val layout = layout ?: return emptyList()
    val p = position(slot) ?: return emptyList()
    return interaction.markers.mapNotNull { marker ->
      val v = marker.values.at(geometry, slot) ?: return@mapNotNull null
      if (!v.isFinite() || v < -0.001 || v > 1.001) return@mapNotNull null
      val point = if (interaction.mode == "y") layout.point(v, p, layout.plot) else layout.point(p, v, layout.plot)
      point to marker
    }
  }

  fun sectorAngles(slot: Int): Pair<Double, Double>? {
    val range = interaction.sectorAngles ?: return null
    val a = range.at(geometry, slot * 2) ?: return null
    val b = range.at(geometry, slot * 2 + 1) ?: return null
    return a to b
  }

  /** The anchor reported to JavaScript, in pixels. */
  fun anchor(slot: Int): PointF {
    val layout = layout ?: return PointF()
    if (interaction.mode == "sector") {
      val (a, b) = sectorAngles(slot) ?: return PointF()
      val mid = (a + b) / 2
      val sq = layout.square
      val r = sq.width() / 2 * ((interaction.sectorOuter + interaction.sectorInner) / 2).toFloat()
      return PointF(sq.centerX() + r * sin(mid).toFloat(), sq.centerY() - r * cos(mid).toFloat())
    }
    val p = position(slot) ?: return PointF()
    val markers = markerPoints(slot)
    if (interaction.mode == "y") return PointF(markers.maxOfOrNull { it.first.x } ?: layout.plot.right, layout.y(p))
    return PointF(layout.x(p), markers.minOfOrNull { it.first.y } ?: layout.plot.top)
  }

  /** Where a range selection's callout points: the middle of the range, at the top of the plot. */
  fun rangeAnchor(): PointF {
    val layout = layout ?: return PointF()
    val (a, b) = range ?: return PointF()
    val pa = position(a) ?: return PointF()
    val pb = position(b) ?: return PointF()
    if (interaction.mode == "y") return PointF(layout.plot.right, (layout.y(pa) + layout.y(pb)) / 2)
    return PointF((layout.x(pa) + layout.x(pb)) / 2, layout.plot.top)
  }

  override fun onDraw(canvas: Canvas) {
    val layout = layout ?: return
    val plot = layout.plot
    val content = callout
    val style = interaction.callout
    val r = range
    if (r != null) {
      val pa = position(r.first)
      val pb = position(r.second)
      if (pa != null && pb != null) {
        val save = canvas.save()
        canvas.clipRect(plot.left - 1, plot.top - 1, plot.right + 1, plot.bottom + 1)
        interaction.rangeFill?.let { color ->
          fill.color = color
          if (interaction.mode == "y") {
            val y0 = layout.y(pa)
            val y1 = layout.y(pb)
            canvas.drawRect(plot.left, min(y0, y1), plot.right, max(y0, y1), fill)
          } else {
            val x0 = layout.x(pa)
            val x1 = layout.x(pb)
            canvas.drawRect(min(x0, x1), plot.top, max(x0, x1), plot.bottom, fill)
          }
        }
        drawSelection(canvas, layout, r.first, false)
        drawSelection(canvas, layout, r.second, false)
        canvas.restoreToCount(save)
        if (content != null && style != null) drawCallout(canvas, layout, content, style, rangeAnchor(), emptyList())
      }
      return
    }
    if (slot < 0) return
    if (interaction.mode == "sector") {
      drawSlice(canvas, layout)
    } else {
      val save = canvas.save()
      // Zoomed in, a selection scrolled out of view is not drawn.
      if (layout.isZoomed) {
        val m = 12 * layout.density
        canvas.clipRect(plot.left - m, plot.top - m, plot.right + m, plot.bottom + m)
      }
      drawSelection(canvas, layout, slot, true)
      canvas.restoreToCount(save)
    }
    if (content != null && style != null) drawCallout(canvas, layout, content, style, anchor(slot), markerPoints(slot).map { it.first })
  }

  /** Band, crosshair and markers of one slot. */
  private fun drawSelection(canvas: Canvas, layout: ChartLayout, slot: Int, band: Boolean) {
    val d = layout.density
    val plot = layout.plot
    val p = position(slot) ?: return
    val markers = markerPoints(slot)
    if (band) interaction.bandThickness?.let { t ->
      fill.color = interaction.bandColor
      val scale = (1 / layout.window.span).toFloat()
      if (interaction.mode == "y") {
        val h = t.toFloat() * plot.height() * scale
        val y = layout.y(p)
        canvas.drawRect(plot.left, y - h / 2, plot.right, y + h / 2, fill)
      } else {
        val w = t.toFloat() * plot.width() * scale
        val x = layout.x(p)
        canvas.drawRect(x - w / 2, plot.top, x + w / 2, plot.bottom, fill)
      }
    }
    if (interaction.mode != "y") interaction.crosshairX?.let {
      ChartPainter.applyStroke(stroke, it, d)
      val x = layout.x(p)
      canvas.drawLine(x, plot.top, x, plot.bottom, stroke)
    }
    if (interaction.mode == "y" || interaction.mode == "xy") interaction.crosshairY?.let {
      val y = if (interaction.mode == "xy") markers.firstOrNull()?.first?.y else layout.y(p)
      if (y != null) {
        ChartPainter.applyStroke(stroke, it, d)
        canvas.drawLine(plot.left, y, plot.right, y, stroke)
      }
    }
    for ((point, marker) in markers) {
      fill.color = marker.ringColor
      canvas.drawCircle(point.x, point.y, (marker.radius + marker.ringWidth).toFloat() * d, fill)
      fill.color = marker.color
      canvas.drawCircle(point.x, point.y, marker.radius.toFloat() * d, fill)
    }
  }

  private fun drawSlice(canvas: Canvas, layout: ChartLayout) {
    val (a, b) = sectorAngles(slot) ?: return
    val color = sliceColors.getOrNull(slot) ?: return
    val sq = layout.square
    val cx = sq.centerX()
    val cy = sq.centerY()
    val outer = sq.width() / 2 * interaction.sectorOuter.toFloat() + 6 * layout.density
    val inner = sq.width() / 2 * interaction.sectorInner.toFloat()
    val start = Math.toDegrees(a).toFloat() - 90f
    val sweep = Math.toDegrees(b - a).toFloat()
    val path = Path()
    path.arcTo(RectF(cx - outer, cy - outer, cx + outer, cy + outer), start, sweep, true)
    if (inner > 0) path.arcTo(RectF(cx - inner, cy - inner, cx + inner, cy + inner), start + sweep, -sweep, false) else path.lineTo(cx, cy)
    path.close()
    fill.color = color
    canvas.drawPath(path, fill)
  }

  private fun drawCallout(canvas: Canvas, layout: ChartLayout, content: ChartCallout, style: ChartCalloutStyle, anchor: PointF, points: List<PointF>) {
    val d = layout.density
    val size = style.fontSize
    val scale = layout.fontScale
    val title = textPaint(ChartFont(size - 1, "medium", style.titleColor, false), d, scale)
    val name = textPaint(ChartFont(size, "regular", style.secondaryColor, false), d, scale)
    val value = textPaint(ChartFont(size, "semibold", style.textColor, true), d, scale)
    val multiple = content.rows.size > 1
    val padding = 8 * d
    val dot = if (multiple) 8 * d else 0f
    val dotGap = if (multiple) 6 * d else 0f
    val columnGap = if (multiple) 12 * d else 0f
    val rowGap = 3 * d
    val tfm = title.fontMetrics
    val vfm = value.fontMetrics
    val titleHeight = tfm.descent - tfm.ascent
    val rowHeight = vfm.descent - vfm.ascent
    val nameWidth = if (multiple) content.rows.maxOfOrNull { name.measureText(it.second) } ?: 0f else 0f
    val valueWidth = content.rows.maxOfOrNull { value.measureText(it.third) } ?: 0f
    val width = max(title.measureText(content.title), dot + dotGap + nameWidth + columnGap + valueWidth) + padding * 2
    val height = padding * 2 + (if (content.title.isEmpty()) 0f else titleHeight + if (content.rows.isEmpty()) 0f else 4 * d) +
      content.rows.size * rowHeight + max(0, content.rows.size - 1) * rowGap
    val b = RectF(layout.bounds).apply { inset(2 * d, 2 * d) }
    val frame = RectF(anchor.x - width / 2, 0f, anchor.x + width / 2, height)
    if ((style.placement == "point" || interaction.mode == "y") && range == null) {
      frame.offsetTo(frame.left, anchor.y - height - 12 * d)
      if (frame.top < b.top) frame.offsetTo(frame.left, anchor.y + 12 * d)
    } else {
      frame.offsetTo(frame.left, b.top)
      val grown = RectF(frame).apply { inset(-6 * d, -6 * d) }
      if (points.any { grown.contains(it.x, it.y) }) {
        val right = anchor.x + 12 * d
        frame.offsetTo(if (right + width <= b.right) right else anchor.x - 12 * d - width, frame.top)
      }
    }
    frame.offsetTo(min(max(frame.left, b.left), b.right - width), min(max(frame.top, b.top), b.bottom - height))
    fill.color = style.background
    fill.setShadowLayer(8 * d, 0f, 2 * d, 0x2e000000)
    val r = style.radius.toFloat() * d
    canvas.drawRoundRect(frame, r, r, fill)
    fill.clearShadowLayer()
    var y = frame.top + padding
    if (content.title.isNotEmpty()) {
      canvas.drawText(content.title, frame.left + padding, y - tfm.ascent, title)
      y += titleHeight + if (content.rows.isEmpty()) 0f else 4 * d
    }
    for ((color, label, text) in content.rows) {
      var x = frame.left + padding
      if (multiple) {
        fill.color = color
        canvas.drawRoundRect(x, y + (rowHeight - dot) / 2, x + dot, y + (rowHeight + dot) / 2, 2 * d, 2 * d, fill)
        x += dot + dotGap
        canvas.drawText(label, x, y - vfm.ascent, name)
      }
      canvas.drawText(text, frame.right - padding - value.measureText(text), y - vfm.ascent, value)
      y += rowHeight + rowGap
    }
  }
}
