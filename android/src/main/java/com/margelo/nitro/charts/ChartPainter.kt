package com.margelo.nitro.charts

import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import kotlin.math.max
import kotlin.math.min

/** Draws a scene on a Canvas. Mirrors `ios/ChartPainter.swift`. */
internal object ChartPainter {
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

  fun draw(canvas: Canvas, layout: ChartLayout, scene: ChartScene, geometry: DoubleArray, layers: List<ChartDrawnLayer>) {
    val plot = layout.plot
    scene.plotBackground?.let {
      fill.shader = null
      fill.color = it
      canvas.drawRect(plot, fill)
    }
    drawGrid(canvas, layout)
    for (drawn in layers) {
      val opacity = drawn.opacity * drawn.layer.opacity.toFloat()
      if (opacity <= 0.001f) continue
      val save = if (opacity < 0.999f) canvas.saveLayerAlpha(null, (opacity * 255).toInt()) else canvas.save()
      // Zoomed in, everything in plot space scrolls under the plot's edges.
      if (drawn.layer.clip || (layout.isZoomed && drawn.layer.space == "plot")) {
        val outset = (drawn.layer.stroke?.width ?: 0.0).toFloat() * layout.density / 2 + layout.density
        canvas.clipRect(plot.left - outset, plot.top - outset, plot.right + outset, plot.bottom + outset)
      }
      drawLayer(canvas, drawn, layout, geometry)
      canvas.restoreToCount(save)
    }
    drawAxes(canvas, layout)
  }

  private val dashEffects = HashMap<String, DashPathEffect>()

  /** Dash effects are kept: strokes are applied on every frame. */
  private fun dashEffect(dash: DoubleArray, density: Float): DashPathEffect {
    val key = "${dash.contentToString()}|$density"
    dashEffects[key]?.let { return it }
    if (dashEffects.size > 64) dashEffects.clear()
    val intervals = FloatArray(if (dash.size % 2 == 0) dash.size else dash.size * 2) { (dash[it % dash.size] * density).toFloat() }
    return DashPathEffect(intervals, 0f).also { dashEffects[key] = it }
  }

  fun applyStroke(paint: Paint, s: ChartStroke, density: Float) {
    paint.shader = null
    paint.style = Paint.Style.STROKE
    paint.color = s.color
    paint.strokeWidth = s.width.toFloat() * density
    val dash = s.dash
    paint.pathEffect = if (dash != null && dash.isNotEmpty()) dashEffect(dash, density) else null
    paint.strokeCap = when (s.cap) {
      "round" -> Paint.Cap.ROUND
      "square" -> Paint.Cap.SQUARE
      else -> Paint.Cap.BUTT
    }
    paint.strokeJoin = when (s.join) {
      "round" -> Paint.Join.ROUND
      "bevel" -> Paint.Join.BEVEL
      else -> Paint.Join.MITER
    }
  }

  private fun gradientShader(g: ChartGradient, layout: ChartLayout, rect: RectF): Shader? {
    val from = layout.point(g.from.getOrElse(0) { 0.0 }, g.from.getOrElse(1) { 0.0 }, rect)
    val to = layout.point(g.to.getOrElse(0) { 0.0 }, g.to.getOrElse(1) { 0.0 }, rect)
    if (g.colors.isEmpty()) return null
    if (g.colors.size == 1) return LinearGradient(from.x, from.y, to.x, to.y, g.colors[0], g.colors[0], Shader.TileMode.CLAMP)
    return LinearGradient(from.x, from.y, to.x, to.y, g.colors, g.offsets, Shader.TileMode.CLAMP)
  }

  private fun drawGrid(canvas: Canvas, layout: ChartLayout) {
    val plot = layout.plot
    for (axis in layout.axes) {
      val grid = axis.axis.grid ?: continue
      applyStroke(stroke, grid, layout.density)
      for (p in axis.tickPositions) {
        if (axis.axis.isVertical) {
          if (p < plot.top - 1 || p > plot.bottom + 1) continue
          canvas.drawLine(plot.left, p, plot.right, p, stroke)
        } else {
          if (p < plot.left - 1 || p > plot.right + 1) continue
          canvas.drawLine(p, plot.top, p, plot.bottom, stroke)
        }
      }
    }
  }

  private fun drawAxes(canvas: Canvas, layout: ChartLayout) {
    val plot = layout.plot
    val d = layout.density
    for (axis in layout.axes) {
      axis.axis.line?.let { line ->
        applyStroke(stroke, line, d)
        when (axis.axis.position) {
          "left" -> canvas.drawLine(plot.left, plot.top, plot.left, plot.bottom, stroke)
          "right" -> canvas.drawLine(plot.right, plot.top, plot.right, plot.bottom, stroke)
          "top" -> canvas.drawLine(plot.left, plot.top, plot.right, plot.top, stroke)
          else -> canvas.drawLine(plot.left, plot.bottom, plot.right, plot.bottom, stroke)
        }
      }
      if (axis.axis.tickLength > 0) {
        applyStroke(stroke, axis.axis.tickStroke ?: axis.axis.line ?: ChartStroke(axis.axis.font.color, null, 1.0, null, null, null), d)
        stroke.pathEffect = null
        val l = axis.axis.tickLength.toFloat() * d
        for (p in axis.tickPositions) {
          when (axis.axis.position) {
            "left" -> canvas.drawLine(plot.left - l, p, plot.left, p, stroke)
            "right" -> canvas.drawLine(plot.right, p, plot.right + l, p, stroke)
            "top" -> canvas.drawLine(p, plot.top - l, p, plot.top, stroke)
            else -> canvas.drawLine(p, plot.bottom, p, plot.bottom + l, stroke)
          }
        }
      }
      for (label in axis.labels) {
        val fm = label.paint.fontMetrics
        canvas.drawText(label.text, label.frame.left, label.frame.top - fm.ascent, label.paint)
      }
      axis.title?.let { title ->
        val fm = title.paint.fontMetrics
        val width = title.paint.measureText(title.text)
        val height = fm.descent - fm.ascent
        val save = canvas.save()
        canvas.translate(title.frame.centerX(), title.frame.centerY())
        if (axis.axis.isVertical) canvas.rotate(if (axis.axis.position == "left") -90f else 90f)
        canvas.drawText(title.text, -width / 2, -height / 2 - fm.ascent, title.paint)
        canvas.restoreToCount(save)
      }
    }
  }

  private fun drawLayer(canvas: Canvas, drawn: ChartDrawnLayer, layout: ChartLayout, geometry: DoubleArray) {
    val layer = drawn.layer
    val rect = layout.rect(layer.space)
    when (layer.kind) {
      "path" -> {
        // A line only: segments left or right of the plot are dropped (zoomed series run on).
        val pad = (layer.stroke?.width ?: 0.0).toFloat() * layout.density + 1
        val path = if (layer.fill == null && layer.stroke?.dash?.isNotEmpty() != true && layout.isZoomed && layout.window.axis != "y" && rect === layout.plot) culledPath(drawn.values, layout, rect, layout.plot.left - pad, layout.plot.right + pad) else makePath(drawn.values, layout, rect)
        layer.fill?.let { f ->
          fill.shader = null
          when (f) {
            is ChartFill.Solid -> fill.color = f.color
            is ChartFill.Linear -> {
              fill.color = -1
              fill.shader = gradientShader(f.gradient, layout, rect)
            }
          }
          canvas.drawPath(path, fill)
          fill.shader = null
        }
        layer.stroke?.let { s ->
          applyStroke(stroke, s, layout.density)
          s.gradient?.let {
            stroke.color = -1
            stroke.shader = gradientShader(it, layout, rect)
          }
          canvas.drawPath(path, stroke)
          stroke.shader = null
        }
      }
      "rects" -> drawRects(canvas, drawn.values, layer, layout, rect, geometry)
      "points" -> drawPoints(canvas, drawn.values, layer, layout, rect, geometry)
      "segments" -> drawSegments(canvas, drawn.values, layer, layout, rect, geometry)
      "labels" -> drawLabels(canvas, layer, layout, rect)
    }
  }

  /**
   * An open path (move, line and curve commands) without the segments entirely left of `left` or
   * right of `right`. The pen moves lazily, so a run of dropped segments costs nothing to stroke.
   */
  private fun culledPath(v: DoubleArray, layout: ChartLayout, rect: RectF, left: Float, right: Float): Path {
    val path = Path()
    val n = v.size
    var i = 0
    var penX = Float.NaN
    var penY = Float.NaN
    var moved = false
    fun outside(a: Float, b: Float, c: Float = a, d: Float = b) =
      (a < left && b < left && c < left && d < left) || (a > right && b > right && c > right && d > right)
    while (i < n) {
      when (v[i].toInt()) {
        0 -> {
          if (i + 2 >= n) return path
          penX = layout.x(v[i + 1], rect)
          penY = layout.y(v[i + 2], rect)
          moved = false
          i += 3
        }
        1 -> {
          if (i + 2 >= n) return path
          val x = layout.x(v[i + 1], rect)
          val y = layout.y(v[i + 2], rect)
          if (!penX.isNaN() && !outside(penX, x)) {
            if (!moved) {
              path.moveTo(penX, penY)
              moved = true
            }
            path.lineTo(x, y)
          } else {
            moved = false
          }
          penX = x
          penY = y
          i += 3
        }
        2 -> {
          if (i + 6 >= n) return path
          val x1 = layout.x(v[i + 1], rect)
          val y1 = layout.y(v[i + 2], rect)
          val x2 = layout.x(v[i + 3], rect)
          val y2 = layout.y(v[i + 4], rect)
          val x = layout.x(v[i + 5], rect)
          val y = layout.y(v[i + 6], rect)
          if (!penX.isNaN() && !outside(penX, x, x1, x2)) {
            if (!moved) {
              path.moveTo(penX, penY)
              moved = true
            }
            path.cubicTo(x1, y1, x2, y2, x, y)
          } else {
            moved = false
          }
          penX = x
          penY = y
          i += 7
        }
        3 -> {
          if (moved) path.close()
          i += 1
        }
        else -> return path
      }
    }
    return path
  }

  fun makePath(v: DoubleArray, layout: ChartLayout, rect: RectF): Path {
    val path = Path()
    var i = 0
    var empty = true
    val n = v.size
    while (i < n) {
      when (v[i].toInt()) {
        0 -> {
          if (i + 2 >= n) return path
          path.moveTo(layout.x(v[i + 1], rect), layout.y(v[i + 2], rect))
          empty = false
          i += 3
        }
        1 -> {
          if (i + 2 >= n) return path
          if (empty) path.moveTo(layout.x(v[i + 1], rect), layout.y(v[i + 2], rect)) else path.lineTo(layout.x(v[i + 1], rect), layout.y(v[i + 2], rect))
          empty = false
          i += 3
        }
        2 -> {
          if (i + 6 >= n) return path
          // As on iOS: a path that starts with a curve starts at its end point.
          if (empty) path.moveTo(layout.x(v[i + 5], rect), layout.y(v[i + 6], rect))
          else path.cubicTo(
            layout.x(v[i + 1], rect), layout.y(v[i + 2], rect),
            layout.x(v[i + 3], rect), layout.y(v[i + 4], rect),
            layout.x(v[i + 5], rect), layout.y(v[i + 6], rect),
          )
          empty = false
          i += 7
        }
        3 -> {
          path.close()
          i += 1
        }
        else -> return path
      }
    }
    return path
  }

  private fun colorAt(range: ChartRange?, index: Int, geometry: DoubleArray): Int? = range?.at(geometry, index)?.let { colorOf(it) }

  private fun drawRects(canvas: Canvas, v: DoubleArray, layer: ChartLayer, layout: ChartLayout, rect: RectF, geometry: DoubleArray) {
    val count = v.size / 4
    val combined = Path()
    val outline = Path()
    val d = layout.density
    for (i in 0 until count) {
      val k = i * 4
      val position = v[k]
      val thickness = v[k + 1]
      val base = v[k + 2]
      val end = v[k + 3]
      if (!position.isFinite() || !thickness.isFinite() || !base.isFinite() || !end.isFinite()) continue
      val horizontal = layer.horizontal
      val ax = if (horizontal) layout.x(base, rect) else layout.x(position, rect)
      val ay = if (horizontal) layout.y(position, rect) else layout.y(base, rect)
      val bx = if (horizontal) layout.x(end, rect) else layout.x(position + thickness, rect)
      val by = if (horizontal) layout.y(position + thickness, rect) else layout.y(end, rect)
      val frame = RectF(min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))
      layer.minLength?.let { minLength ->
        val m = minLength.toFloat() * d
        if (horizontal && frame.width() < m) frame.inset((frame.width() - m) / 2, 0f)
        if (!horizontal && frame.height() < m) frame.inset(0f, (frame.height() - m) / 2)
      }
      val along = if (horizontal) frame.width() else frame.height()
      if (along < 0.01f) continue
      val positive = end >= base
      val across = if (horizontal) frame.height() else frame.width()
      val r = min((if (layer.radius.isNaN()) 0.0 else layer.radius).toFloat() * d, min(across / 2, if (layer.radiusBase) along / 2 else along))
      val path = Path()
      if (r <= 0.25f) {
        path.addRect(frame, Path.Direction.CW)
      } else {
        // Corner radii: top-left, top-right, bottom-right, bottom-left (x, y pairs).
        val rightEnd = positive != layout.rtl
        val radii = when {
          layer.radiusBase -> floatArrayOf(r, r, r, r, r, r, r, r)
          horizontal && rightEnd -> floatArrayOf(0f, 0f, r, r, r, r, 0f, 0f)
          horizontal -> floatArrayOf(r, r, 0f, 0f, 0f, 0f, r, r)
          positive -> floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
          else -> floatArrayOf(0f, 0f, 0f, 0f, r, r, r, r)
        }
        path.addRoundRect(frame, radii, Path.Direction.CW)
      }
      if (layer.stroke != null) outline.addPath(path)
      val color = colorAt(layer.colors, i, geometry)
      if (color != null) {
        if ((color ushr 24) == 0) continue
        fill.shader = null
        fill.color = color
        canvas.drawPath(path, fill)
      } else {
        combined.addPath(path)
      }
    }
    when (val f = layer.fill) {
      is ChartFill.Solid -> {
        fill.shader = null
        fill.color = f.color
        canvas.drawPath(combined, fill)
      }
      is ChartFill.Linear -> {
        fill.color = -1
        fill.shader = gradientShader(f.gradient, layout, rect)
        canvas.drawPath(combined, fill)
        fill.shader = null
      }
      null -> Unit
    }
    layer.stroke?.let {
      applyStroke(stroke, it, d)
      canvas.drawPath(outline, stroke)
    }
  }

  fun shapePath(shape: String?, cx: Float, cy: Float, r: Float): Path {
    val path = Path()
    when (shape) {
      "square" -> path.addRect(cx - r, cy - r, cx + r, cy + r, Path.Direction.CW)
      "diamond" -> {
        path.moveTo(cx, cy - r * 1.2f); path.lineTo(cx + r * 1.2f, cy); path.lineTo(cx, cy + r * 1.2f); path.lineTo(cx - r * 1.2f, cy); path.close()
      }
      "triangle" -> {
        path.moveTo(cx, cy - r * 1.25f); path.lineTo(cx + r * 1.1f, cy + r * 0.75f); path.lineTo(cx - r * 1.1f, cy + r * 0.75f); path.close()
      }
      else -> path.addCircle(cx, cy, r, Path.Direction.CW)
    }
    return path
  }

  private fun drawPoints(canvas: Canvas, v: DoubleArray, layer: ChartLayer, layout: ChartLayout, rect: RectF, geometry: DoubleArray) {
    val sizes = layer.sizes?.values(geometry)
    val d = layout.density
    for (i in 0 until v.size / 2) {
      val x = v[i * 2]
      val y = v[i * 2 + 1]
      if (!x.isFinite() || !y.isFinite()) continue
      val r = (sizes?.getOrNull(i) ?: layer.radius.takeIf { !it.isNaN() } ?: 3.0).toFloat() * d
      if (!(r > 0f)) continue
      val path = shapePath(layer.shape, layout.x(x, rect), layout.y(y, rect), r)
      fill.shader = null
      fill.color = colorAt(layer.colors, i, geometry) ?: layer.color ?: 0xff000000.toInt()
      canvas.drawPath(path, fill)
      layer.stroke?.let {
        applyStroke(stroke, it, d)
        canvas.drawPath(path, stroke)
      }
    }
  }

  private fun drawSegments(canvas: Canvas, v: DoubleArray, layer: ChartLayer, layout: ChartLayout, rect: RectF, geometry: DoubleArray) {
    val s = layer.stroke ?: return
    applyStroke(stroke, s, layout.density)
    for (i in 0 until v.size / 4) {
      val k = i * 4
      if (!v[k].isFinite() || !v[k + 1].isFinite() || !v[k + 2].isFinite() || !v[k + 3].isFinite()) continue
      // Segments past the end of `colors` use the stroke's own color, not the previous segment's.
      val color = colorAt(layer.colors, i, geometry) ?: s.color
      if ((color ushr 24) == 0) continue
      stroke.color = color
      canvas.drawLine(layout.x(v[k], rect), layout.y(v[k + 1], rect), layout.x(v[k + 2], rect), layout.y(v[k + 3], rect), stroke)
    }
  }

  private fun drawLabels(canvas: Canvas, layer: ChartLayer, layout: ChartLayout, rect: RectF) {
    val d = layout.density
    for (item in layer.items) {
      val paint = textPaint(item.font, d, layout.fontScale)
      val fm = paint.fontMetrics
      val width = textWidth(paint, item.text)
      val height = fm.descent - fm.ascent
      val padding = (item.padding ?: if (item.background == null) 0.0 else 4.0).toFloat() * d
      val bw = width + padding * 2
      val bh = height + padding * 2
      var x = layout.x(item.x, rect) + item.dx.toFloat() * d * (if (layout.rtl) -1 else 1)
      var y = layout.y(item.y, rect) + item.dy.toFloat() * d
      var align = item.align
      if (layout.rtl) align = if (align == "start") "end" else if (align == "end") "start" else align
      x -= when (align) { "start" -> 0f; "end" -> bw; else -> bw / 2 }
      y -= when (item.baseline) { "top" -> 0f; "bottom" -> bh; else -> bh / 2 }
      val frame = RectF(x, y, x + bw, y + bh)
      if (layer.keepInside) {
        val b = layout.bounds
        if (frame.left < b.left) frame.offset(b.left - frame.left, 0f)
        if (frame.right > b.right) frame.offset(b.right - frame.right, 0f)
        if (frame.top < b.top) frame.offset(0f, b.top - frame.top)
        if (frame.bottom > b.bottom) frame.offset(0f, b.bottom - frame.bottom)
      }
      item.background?.let {
        fill.shader = null
        fill.color = it
        val r = item.radius.toFloat() * d
        canvas.drawRoundRect(frame, r, r, fill)
      }
      canvas.drawText(item.text, frame.left + padding, frame.top + padding - fm.ascent, paint)
    }
  }
}
