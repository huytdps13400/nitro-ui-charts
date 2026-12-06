package com.margelo.nitro.charts

import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** A layer as drawn in one frame. */
internal class ChartDrawnLayer(val layer: ChartLayer, val values: DoubleArray, val opacity: Float)

/**
 * Interpolates layers between scenes, the same way as the iOS renderer: a layer animates from what
 * is on screen, a new layer from its `from` numbers, other layers fade in, removed layers fade out.
 */
internal class ChartAnimator {
  private class State(val layer: ChartLayer, val start: DoubleArray?, val target: DoubleArray, val fadesIn: Boolean)
  private class Exiting(val layer: ChartLayer, val values: DoubleArray, val opacity: Float)

  private var states: List<State> = emptyList()
  private var exiting: List<Exiting> = emptyList()
  private var startTime = 0L
  private var duration = 0.0
  private var easing = "easeOut"
  private var damping = 0.9
  var progress = 1.0
    private set

  val isRunning get() = progress < 1

  fun setScene(scene: ChartScene, geometry: DoubleArray, nowNanos: Long, animated: Boolean) {
    // The same numbers again (a scene that only changed styles or the selection): keep animating.
    if (exiting.isEmpty() && states.size == scene.layers.size) {
      val same = states.indices.all { i ->
        val state = states[i]
        val layer = scene.layers[i]
        state.layer.key == layer.key && state.target.contentEquals(layer.data?.values(geometry) ?: DoubleArray(0))
      }
      if (same) {
        states = states.indices.map { State(scene.layers[it], states[it].start, states[it].target, states[it].fadesIn) }
        return
      }
    }
    val current = drawnLayers()
    val previous = current.filter { it.opacity > 0 }.associateBy { it.layer.key }
    val matched = HashSet<String>()
    states = scene.layers.map { layer ->
      val target = layer.data?.values(geometry) ?: DoubleArray(0)
      val old = previous[layer.key]
      val from = layer.from?.values(geometry)
      when {
        // New items: JavaScript drew the old picture in the new structure.
        layer.morph && from != null && compatible(from, target, layer.kind) -> {
          if (old != null) matched.add(layer.key)
          State(layer, from, target, false)
        }
        old != null && old.opacity >= 0.999f && compatible(old.values, target, layer.kind) -> {
          matched.add(layer.key)
          State(layer, old.values, target, false)
        }
        old != null && layer.kind == "labels" && old.opacity >= 0.999f -> {
          matched.add(layer.key)
          State(layer, null, target, false)
        }
        else -> {
          if (old == null && from != null && compatible(from, target, layer.kind)) State(layer, from, target, false)
          else State(layer, null, target, old != null || animated)
        }
      }
    }
    exiting = current.filter { it.opacity > 0.01f && it.layer.key !in matched }.map { Exiting(it.layer, it.values, it.opacity) }
    duration = if (animated) max(0.0, scene.duration / 1000) else 0.0
    easing = scene.easing
    damping = scene.damping
    startTime = nowNanos
    progress = if (duration > 0) 0.0 else 1.0
    if (duration == 0.0) exiting = emptyList()
  }

  fun tick(nowNanos: Long): Boolean {
    if (duration <= 0) {
      progress = 1.0
      exiting = emptyList()
      return false
    }
    progress = ((nowNanos - startTime) / 1e9 / duration).coerceIn(0.0, 1.0)
    if (progress >= 1) exiting = emptyList()
    return progress < 1
  }

  fun drawnLayers(): List<ChartDrawnLayer> {
    val eased = ease(progress)
    val out = ArrayList<ChartDrawnLayer>(exiting.size + states.size)
    for (e in exiting) out.add(ChartDrawnLayer(e.layer, e.values, e.opacity * (1 - progress).toFloat()))
    for (s in states) {
      val start = s.start
      val values = if (start != null && progress < 1 && start.size == s.target.size) {
        DoubleArray(s.target.size) { i ->
          val a = start[i]
          val b = s.target[i]
          if (a.isFinite() && b.isFinite()) a + (b - a) * eased else b
        }
      } else s.target
      out.add(ChartDrawnLayer(s.layer, values, if (s.fadesIn) min(1.0, progress * 1.6).toFloat() else 1f))
    }
    return out
  }

  private fun compatible(a: DoubleArray, b: DoubleArray, kind: String): Boolean {
    if (a.size != b.size || a.isEmpty()) return false
    if (kind != "path") return true
    var i = 0
    while (i < a.size) {
      if (a[i] != b[i]) return false
      i += when (a[i].toInt()) {
        0, 1 -> 3
        2 -> 7
        3 -> 1
        else -> return false
      }
    }
    return true
  }

  private fun ease(t: Double): Double {
    if (t >= 1) return 1.0
    return when (easing) {
      "linear" -> t
      "easeInOut" -> if (t < 0.5) 4 * t * t * t else 1 - (-2 * t + 2).pow(3) / 2
      "spring" -> {
        val zeta = damping.coerceIn(0.05, 1.0)
        val omega = 6.5 / zeta
        if (zeta >= 0.999) {
          1 - (1 + omega * t) * exp(-omega * t)
        } else {
          val damped = omega * sqrt(1 - zeta * zeta)
          1 - exp(-zeta * omega * t) * (cos(damped * t) + (zeta * omega / damped) * sin(damped * t))
        }
      }
      else -> 1 - (1 - t).pow(3)
    }
  }
}
