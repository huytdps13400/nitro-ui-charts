package com.margelo.nitro.charts

import org.json.JSONArray
import org.json.JSONObject

// The scene JavaScript sends (`src/core/scene.ts` is the source of truth). Arrays of numbers live
// in the geometry array and are referenced by ranges. Colors are 0xRRGGBBAA; sizes are in dp.

internal data class ChartRange(val offset: Int, val length: Int) {
  fun values(geometry: DoubleArray): DoubleArray {
    val start = offset.coerceIn(0, geometry.size)
    val end = (offset + length).coerceIn(start, geometry.size)
    return geometry.copyOfRange(start, end)
  }

  fun at(geometry: DoubleArray, index: Int): Double? {
    if (index < 0 || index >= length) return null
    val k = offset + index
    return if (k in geometry.indices) geometry[k] else null
  }

  companion object {
    fun from(value: Any?): ChartRange? {
      val array = value as? JSONArray ?: return null
      return ChartRange(array.optDouble(0, 0.0).toInt(), array.optDouble(1, 0.0).toInt())
    }
  }
}

/** Converts 0xRRGGBBAA to Android's 0xAARRGGBB. */
internal fun argb(rgba: Long): Int {
  val v = rgba and 0xffffffffL
  val a = (v and 0xff).toInt()
  val rgb = (v ushr 8).toInt() and 0xffffff
  return (a shl 24) or rgb
}

internal fun colorOf(value: Double): Int = if (value.isFinite()) argb(value.toLong()) else 0

private fun JSONObject.color(name: String): Int? = if (has(name) && !isNull(name)) colorOf(getDouble(name)) else null

private fun JSONObject.doubleOrNull(name: String): Double? = if (has(name) && !isNull(name)) getDouble(name) else null

private fun JSONObject.stringOrNull(name: String): String? = if (has(name) && !isNull(name)) getString(name) else null

private fun JSONArray.doubles(): DoubleArray = DoubleArray(length()) { optDouble(it, Double.NaN) }

internal class ChartGradient(val from: DoubleArray, val to: DoubleArray, val offsets: FloatArray, val colors: IntArray) {
  companion object {
    fun parse(json: JSONObject?): ChartGradient? {
      json ?: return null
      val stops = json.optJSONArray("stops") ?: return null
      val pairs = (0 until stops.length()).mapNotNull { stops.optJSONArray(it)?.takeIf { s -> s.length() >= 2 } }.sortedBy { it.optDouble(0, 0.0) }
      // No stops: no gradient (a LinearGradient without colors throws while drawing).
      if (pairs.isEmpty()) return null
      return ChartGradient(
        json.optJSONArray("from")?.doubles() ?: doubleArrayOf(0.0, 0.0),
        json.optJSONArray("to")?.doubles() ?: doubleArrayOf(0.0, 1.0),
        FloatArray(pairs.size) { pairs[it].getDouble(0).toFloat().coerceIn(0f, 1f) },
        IntArray(pairs.size) { colorOf(pairs[it].getDouble(1)) },
      )
    }
  }
}

internal class ChartStroke(
  val color: Int,
  val gradient: ChartGradient?,
  val width: Double,
  val dash: DoubleArray?,
  val cap: String?,
  val join: String?,
) {
  companion object {
    fun parse(json: JSONObject?): ChartStroke? {
      json ?: return null
      return ChartStroke(
        json.color("color") ?: 0,
        ChartGradient.parse(json.optJSONObject("gradient")),
        json.optDouble("width", 1.0),
        json.optJSONArray("dash")?.doubles(),
        json.stringOrNull("cap"),
        json.stringOrNull("join"),
      )
    }
  }
}

internal sealed class ChartFill {
  class Solid(val color: Int) : ChartFill()
  class Linear(val gradient: ChartGradient) : ChartFill()

  companion object {
    fun parse(json: JSONObject?): ChartFill? {
      json ?: return null
      return if (json.optString("type") == "linear") ChartGradient.parse(json)?.let { Linear(it) } else Solid(json.color("color") ?: 0)
    }
  }
}

internal class ChartFont(val size: Double, val weight: String, val color: Int, val tabular: Boolean) {
  companion object {
    fun parse(json: JSONObject?): ChartFont {
      json ?: return ChartFont(11.0, "regular", 0xff888888.toInt(), false)
      return ChartFont(json.optDouble("size", 11.0), json.optString("weight", "regular"), json.color("color") ?: 0xff888888.toInt(), json.optBoolean("tabular", false))
    }
  }
}

internal class ChartAxis(
  val position: String,
  val ticks: ChartRange,
  val labels: List<String>,
  val font: ChartFont,
  val labelGap: Double,
  val line: ChartStroke?,
  val grid: ChartStroke?,
  val tickLength: Double,
  val tickStroke: ChartStroke?,
  val hideOverlapping: Boolean,
  val minLabelGap: Double,
  val size: Double?,
  val inside: Boolean,
  val title: String?,
  val titleFont: ChartFont?,
) {
  val isVertical get() = position == "left" || position == "right"

  companion object {
    fun parse(json: JSONObject): ChartAxis {
      val labels = json.optJSONArray("labels")
      val title = json.optJSONObject("title")
      return ChartAxis(
        json.optString("position", "bottom"),
        ChartRange.from(json.opt("ticks")) ?: ChartRange(0, 0),
        (0 until (labels?.length() ?: 0)).map { labels!!.optString(it) },
        ChartFont.parse(json.optJSONObject("font")),
        json.optDouble("labelGap", 6.0),
        ChartStroke.parse(json.optJSONObject("line")),
        ChartStroke.parse(json.optJSONObject("grid")),
        json.optDouble("tickLength", 0.0),
        ChartStroke.parse(json.optJSONObject("tickStroke")),
        json.optBoolean("hideOverlapping", true),
        json.optDouble("minLabelGap", 8.0),
        json.doubleOrNull("size"),
        json.optBoolean("inside", false),
        title?.optString("text"),
        title?.let { ChartFont.parse(it.optJSONObject("font")) },
      )
    }
  }
}

internal class ChartLabelItem(
  val x: Double,
  val y: Double,
  val text: String,
  val dx: Double,
  val dy: Double,
  val align: String,
  val baseline: String,
  val font: ChartFont,
  val background: Int?,
  val padding: Double?,
  val radius: Double,
) {
  companion object {
    fun parse(json: JSONObject) = ChartLabelItem(
      json.optDouble("x", 0.0),
      json.optDouble("y", 0.0),
      json.optString("text"),
      json.optDouble("dx", 0.0),
      json.optDouble("dy", 0.0),
      json.optString("align", "center"),
      json.optString("baseline", "middle"),
      ChartFont.parse(json.optJSONObject("font")),
      json.color("background"),
      json.doubleOrNull("padding"),
      json.optDouble("radius", 4.0),
    )
  }
}

internal class ChartLayer(
  val kind: String,
  val id: String,
  val clip: Boolean,
  val opacity: Double,
  val space: String,
  val data: ChartRange?,
  val from: ChartRange?,
  val stroke: ChartStroke?,
  val fill: ChartFill?,
  val horizontal: Boolean,
  val colors: ChartRange?,
  val radius: Double,
  val radiusBase: Boolean,
  val minLength: Double?,
  val sizes: ChartRange?,
  val color: Int?,
  val shape: String?,
  val items: List<ChartLabelItem>,
  val keepInside: Boolean,
  /** Animate from `from` even when the drawn layer could animate itself. */
  val morph: Boolean,
) {
  val key get() = "$kind:$id"

  companion object {
    fun parse(json: JSONObject): ChartLayer {
      val kind = json.optString("kind")
      val dataKey = when (kind) {
        "path" -> "d"
        "rects" -> "r"
        "points" -> "p"
        "segments" -> "s"
        else -> ""
      }
      val items = json.optJSONArray("items")
      return ChartLayer(
        kind,
        json.optString("id"),
        json.optBoolean("clip", false),
        json.optDouble("opacity", 1.0),
        json.optString("space", "plot"),
        ChartRange.from(json.opt(dataKey)),
        ChartRange.from(json.opt("from")),
        ChartStroke.parse(json.optJSONObject("stroke")),
        ChartFill.parse(json.optJSONObject("fill")),
        json.optBoolean("horizontal", false),
        ChartRange.from(json.opt("colors")),
        // NaN when absent: points default to 3, rects to square corners.
        json.optDouble("radius", Double.NaN),
        json.optBoolean("radiusBase", false),
        json.doubleOrNull("minLength"),
        ChartRange.from(json.opt("sizes")),
        json.color("color"),
        json.stringOrNull("shape"),
        (0 until (items?.length() ?: 0)).map { ChartLabelItem.parse(items!!.getJSONObject(it)) },
        json.optBoolean("keepInside", false),
        json.optBoolean("morph", false),
      )
    }
  }
}

internal class ChartMarker(val values: ChartRange, val color: Int, val radius: Double, val ringColor: Int, val ringWidth: Double)

internal class ChartCalloutStyle(
  val background: Int,
  val titleColor: Int,
  val textColor: Int,
  val secondaryColor: Int,
  val fontSize: Double,
  val radius: Double,
  val placement: String,
)

internal class ChartInteraction(
  val mode: String,
  val positions: ChartRange?,
  val positions2: ChartRange?,
  val maxDistance: Double,
  val range: Boolean,
  val rangeFill: Int?,
  val activation: String,
  val longPressMs: Double,
  val crosshairX: ChartStroke?,
  val crosshairY: ChartStroke?,
  val bandThickness: Double?,
  val bandColor: Int,
  val callout: ChartCalloutStyle?,
  val markers: List<ChartMarker>,
  val haptics: Boolean,
  val persist: Boolean,
  val sectorAngles: ChartRange?,
  val sectorInner: Double,
  val sectorOuter: Double,
) {
  companion object {
    fun parse(json: JSONObject?): ChartInteraction {
      val j = json ?: JSONObject()
      val crosshair = j.optJSONObject("crosshair")
      val band = j.optJSONObject("band")
      val callout = j.optJSONObject("callout")
      val sector = j.optJSONObject("sector")
      val markers = j.optJSONArray("markers")
      return ChartInteraction(
        j.optString("mode", "none"),
        ChartRange.from(j.opt("positions")),
        ChartRange.from(j.opt("positions2")),
        j.optDouble("maxDistance", 32.0),
        j.optBoolean("range", false),
        j.color("rangeFill"),
        j.optString("activation", "pan"),
        j.optDouble("longPressMs", 250.0),
        ChartStroke.parse(crosshair?.optJSONObject("x")),
        ChartStroke.parse(crosshair?.optJSONObject("y")),
        band?.optDouble("thickness"),
        band?.color("color") ?: 0,
        callout?.let {
          ChartCalloutStyle(
            it.color("background") ?: 0xff111827.toInt(),
            it.color("titleColor") ?: 0xff9ca3af.toInt(),
            it.color("textColor") ?: -1,
            it.color("secondaryColor") ?: 0xff9ca3af.toInt(),
            it.optDouble("fontSize", 12.0),
            it.optDouble("radius", 8.0),
            it.optString("placement", "top"),
          )
        },
        (0 until (markers?.length() ?: 0)).map {
          val m = markers!!.getJSONObject(it)
          ChartMarker(ChartRange.from(m.opt("values")) ?: ChartRange(0, 0), m.color("color") ?: 0, m.optDouble("radius", 4.0), m.color("ringColor") ?: -1, m.optDouble("ringWidth", 2.0))
        },
        j.optBoolean("haptics", true),
        j.optBoolean("persist", false),
        ChartRange.from(sector?.opt("angles")),
        sector?.optDouble("inner", 0.0) ?: 0.0,
        sector?.optDouble("outer", 1.0) ?: 1.0,
      )
    }
  }
}

internal class ChartScene(
  val insets: DoubleArray,
  val plotBackground: Int?,
  val axes: List<ChartAxis>,
  val layers: List<ChartLayer>,
  val interaction: ChartInteraction,
  val duration: Double,
  val easing: String,
  val damping: Double,
  val label: String?,
  val summary: String?,
  /** Slots TalkBack steps through; the spoken value comes from `setAccessibilityValue`. */
  val valueCount: Int,
  val viewport: ChartViewport?,
  val rtl: Boolean,
  /** Whether text follows the system font size. */
  val fontScaling: Boolean = true,
) {
  companion object {
    val empty = ChartScene(DoubleArray(4), null, emptyList(), emptyList(), ChartInteraction.parse(null), 0.0, "linear", 0.9, null, null, 0, null, false)

    fun parse(text: String): ChartScene {
      val json = JSONObject(text)
      val axes = json.optJSONArray("axes")
      val layers = json.optJSONArray("layers")
      val animation = json.optJSONObject("animation")
      val a11y = json.optJSONObject("accessibility")
      return ChartScene(
        json.optJSONArray("insets")?.doubles() ?: DoubleArray(4),
        json.color("plotBackground"),
        (0 until (axes?.length() ?: 0)).map { ChartAxis.parse(axes!!.getJSONObject(it)) },
        (0 until (layers?.length() ?: 0)).map { ChartLayer.parse(layers!!.getJSONObject(it)) },
        ChartInteraction.parse(json.optJSONObject("interaction")),
        animation?.optDouble("duration", 0.0) ?: 0.0,
        animation?.optString("easing", "easeOut") ?: "easeOut",
        animation?.optDouble("damping", 0.9) ?: 0.9,
        a11y?.stringOrNull("label"),
        a11y?.stringOrNull("summary"),
        a11y?.optDouble("valueCount", 0.0)?.takeIf { it.isFinite() && it > 0 }?.toInt() ?: 0,
        json.optJSONObject("viewport")?.let { ChartViewport.parse(it) },
        json.optBoolean("rtl", false),
        json.optBoolean("fontScaling", true),
      )
    }
  }
}

internal class ChartCallout(val title: String, val rows: List<Triple<Int, String, String>>) {
  companion object {
    fun parse(text: String): ChartCallout? {
      if (text.isEmpty()) return null
      return try {
        val json = JSONObject(text)
        val rows = json.optJSONArray("rows")
        ChartCallout(
          json.optString("title"),
          (0 until (rows?.length() ?: 0)).map {
            val row = rows!!.getJSONObject(it)
            Triple(colorOf(row.optDouble("color", 0.0)), row.optString("name"), row.optString("value"))
          },
        )
      } catch (_: Exception) {
        null
      }
    }
  }
}

/** The visible window of a zoomable chart along one plot axis. */
internal class ChartViewport(
  val axis: String,
  val start: Double,
  val end: Double,
  val scrollable: Boolean,
  val zoomable: Boolean,
  val doubleTapReset: Boolean,
  val minSpan: Double,
  val revision: Double,
) {
  companion object {
    fun parse(j: JSONObject) = ChartViewport(
      j.optString("axis", "x"),
      j.optDouble("start", 0.0),
      j.optDouble("end", 1.0),
      j.optBoolean("scrollable", true),
      j.optBoolean("zoomable", true),
      j.optBoolean("doubleTapReset", true),
      j.optDouble("minSpan", 0.01),
      j.optDouble("revision", 0.0),
    )
  }
}
