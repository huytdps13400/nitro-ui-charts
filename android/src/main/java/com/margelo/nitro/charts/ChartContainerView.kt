package com.margelo.nitro.charts

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.PointF
import android.graphics.RectF
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import com.margelo.nitro.renderer.GestureHost
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

/** Draws the scene; redraws per animation frame. */
internal class ChartContentView(context: Context) : View(context) {
  var layout: ChartLayout? = null
  var scene: ChartScene = ChartScene.empty
  var geometry = DoubleArray(0)
  val animator = ChartAnimator()

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  override fun onDraw(canvas: Canvas) {
    val layout = layout ?: return
    ChartPainter.draw(canvas, layout, scene, geometry, animator.drawnLayers())
  }
}

/**
 * The chart's view: content below, selection overlay above, and touch handling that lets a parent
 * scroll view keep the drags the chart does not use. Mirrors `ios/ChartCanvasView.swift`.
 */
@SuppressLint("ViewConstructor")
internal class ChartContainerView(context: Context) : FrameLayout(context), GestureHost {
  /** Plot rectangle changes, in dp: (width, height, plot). */
  var onPlotLayout: ((Float, Float, RectF) -> Unit)? = null
  /** Selection changes: slot (-1 when cleared) and anchor in dp. */
  var onSelectionChange: ((Int, PointF) -> Unit)? = null
  /** Two-finger range changes: first and last slot, both -1 when it ends. */
  var onRangeSelectionChange: ((Int, Int) -> Unit)? = null
  /** Zoom and scroll changes: the visible window along the viewport's axis. */
  var onViewportChange: ((Double, Double) -> Unit)? = null

  /** NitroUI gesture recognizers attached to the chart observe its touches. */
  override var observeTouch: ((MotionEvent) -> Unit)? = null

  private val content = ChartContentView(context)
  private val overlay = ChartOverlayView(context)
  private val density get() = resources.displayMetrics.density
  /** The system font size multiplier, at most 2 so axis gutters keep room for the plot (iOS parity). */
  private val fontScale get() = if (scene.fontScaling) min(2f, max(0.5f, resources.configuration.fontScale)) else 1f
  /** The measured labels of the current scene; a new window only places them again. */
  private var measured: ChartMeasure? = null
  private var scene = ChartScene.empty
  private var geometry = DoubleArray(0)
  private var layout: ChartLayout? = null
  private var layoutWidth = 0
  private var layoutHeight = 0
  private var reportedPlot: RectF? = null
  private var lastPlot: Triple<Float, Float, RectF>? = null
  private var plotReportPending = false
  private var slot = -1
  /** What TalkBack says for the selected slot, from JavaScript. */
  private var spokenValue: String? = null
  private var range: Pair<Int, Int>? = null
  private var animating = false

  // Viewport: the visible window, and its motion after a fling or a double tap.
  private var window = ChartWindow.full
  private var windowRevision: Double? = null
  private var reportedWindow: ChartWindow? = null
  private var velocity = 0.0
  private var windowAnimation: Triple<ChartWindow, ChartWindow, Long>? = null
  private var lastStep = 0L
  private var scrollStart = ChartWindow.full
  private var pinchWindow = ChartWindow.full
  private var pinchFocus = 0.0

  // Touch tracking.
  private val config = ViewConfiguration.get(context)
  private val slop = config.scaledTouchSlop
  private var downX = 0f
  private var downY = 0f
  private var tracking = false
  private var active = false
  private var moved = false
  private var scrolling = false
  private var pinching = false
  private var ranging = false
  private var tracker: VelocityTracker? = null
  private var lastTapTime = 0L
  private var lastTapX = 0f
  private var lastTapY = 0f
  private var pendingTap: Runnable? = null
  private val activate = Runnable {
    if (tracking && !active && !scrolling && !pinching && !ranging) {
      active = true
      parent?.requestDisallowInterceptTouchEvent(true)
      setSlot(slotAt(downX, downY))
    }
  }

  private var pinchDistance = 0f

  /** The distance between two fingers, at least a finger's width (as UIPinchGestureRecognizer). */
  private fun pinchSpan(event: MotionEvent): Float {
    val d = hypot(event.getX(0) - event.getX(1), event.getY(0) - event.getY(1))
    return max(d, 24 * density)
  }

  private fun startPinch(event: MotionEvent) {
    val layout = layout ?: return
    pinching = true
    scrolling = false
    velocity = 0.0
    windowAnimation = null
    removeCallbacks(activate)
    setSlot(-1)
    active = false
    parent?.requestDisallowInterceptTouchEvent(true)
    pinchWindow = window
    pinchDistance = pinchSpan(event)
    val fx = (event.getX(0) + event.getX(1)) / 2
    val fy = (event.getY(0) + event.getY(1)) / 2
    pinchFocus = window.start + layout.windowFraction(fx, fy) * window.span
  }

  private fun movePinch(event: MotionEvent) {
    val layout = layout ?: return
    if (event.pointerCount < 2 || pinchDistance <= 0) return
    val scale = pinchSpan(event) / pinchDistance
    val minSpan = (scene.viewport?.minSpan ?: 0.01).coerceIn(1e-4, 1.0)
    val span = (pinchWindow.span / max(0.01f, scale)).coerceIn(minSpan, 1.0)
    // The data under the fingers stays under them, also when they move together.
    val fx = (event.getX(0) + event.getX(1)) / 2
    val fy = (event.getY(0) + event.getY(1)) / 2
    val start = pinchFocus - layout.windowFraction(fx, fy) * span
    setWindow(ChartWindow(window.axis, start, start + span))
  }

  init {
    clipChildren = false
    addView(content, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(overlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    isFocusable = true
  }

  fun setScene(next: ChartScene, nextGeometry: DoubleArray) {
    val animated = isAttachedToWindow && !reduceMotion() && next.duration > 0
    content.animator.setScene(next, nextGeometry, System.nanoTime(), animated)
    scene = next
    geometry = nextGeometry
    content.scene = next
    content.geometry = nextGeometry
    overlay.scene = next
    overlay.geometry = nextGeometry
    overlay.sliceColors = next.layers.mapNotNull { (it.fill as? ChartFill.Solid)?.color?.takeIf { _ -> it.kind == "path" } }
    // A gesture the new scene no longer allows ends here.
    if (next.viewport?.zoomable != true) pinching = false
    if (next.viewport?.scrollable != true) scrolling = false
    if (!next.interaction.range) ranging = false
    adoptViewport(next.viewport, animated)
    updateLayout()
    val count = slotCount
    if (slot >= count || next.interaction.mode == "none") setSlot(-1)
    range?.let { if (max(it.first, it.second) >= count || !next.interaction.range) setRange(null) }
    contentDescription = listOfNotNull(next.label, next.summary).joinToString(". ")
    overlay.invalidate()
    content.invalidate()
    if (content.animator.isRunning) startAnimation()
  }

  fun setCallout(callout: ChartCallout?) {
    overlay.callout = callout
    overlay.invalidate()
  }

  fun select(index: Int) = setSlot(if (index in 0 until slotCount) index else -1)

  /**
   * The spoken value of the selected slot. JavaScript sets it from `onSelectionChange`, and again
   * when a new scene changes the selected datum; TalkBack reads a focused view's new state
   * description on its own.
   */
  fun setAccessibilityValue(value: String?) {
    spokenValue = value
    if (slot >= 0 && Build.VERSION.SDK_INT >= 30) stateDescription = value
  }

  /** Number of selectable slots in the current scene. */
  private val slotCount get() = scene.interaction.positions?.length ?: ((scene.interaction.sectorAngles?.length ?: 0) / 2)

  /** Lays out the current scene now; the bounds and plot rectangle in dp, or null without a size. */
  fun measure(): Triple<Float, Float, RectF>? {
    if (width <= 0 || height <= 0) return null
    // `setScene` has just laid the scene out for this size: no second layout.
    val plot = layout?.takeIf { layoutWidth == width && layoutHeight == height }?.plot
      ?: ChartLayout.measure(scene, geometry, width.toFloat(), height.toFloat(), density, fontScale).plot
    val d = density
    return Triple(width / d, height / d, RectF(plot.left / d, plot.top / d, plot.right / d, plot.bottom / d))
  }

  /** Drops the scene and stops animating; the view is being released. */
  fun teardown() {
    removeCallbacks(activate)
    pendingTap?.let { removeCallbacks(it) }
    onPlotLayout = null
    onSelectionChange = null
    onRangeSelectionChange = null
    onViewportChange = null
    velocity = 0.0
    windowAnimation = null
    scene = ChartScene.empty
    geometry = DoubleArray(0)
    content.animator.setScene(ChartScene.empty, geometry, System.nanoTime(), false)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    updateLayout()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    // The font size or density changed while the activity kept running: measure the text again.
    updateLayout()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    // An animation interrupted by a detach (navigation, recycling) finishes instead of freezing.
    if (content.animator.isRunning || velocity != 0.0 || windowAnimation != null) startAnimation()
  }

  /**
   * Lays the scene out again. `remeasure = false` keeps the measured labels and only places them for
   * the visible window: a scroll or pinch frame between two scenes.
   */
  private fun updateLayout(remeasure: Boolean = true) {
    if (width <= 0 || height <= 0) return
    val reuse = measured?.takeIf { !remeasure && layoutWidth == width && layoutHeight == height }
    val measure = reuse ?: ChartLayout.measure(scene, geometry, width.toFloat(), height.toFloat(), density, fontScale).also { measured = it }
    val next = ChartLayout.place(measure, window)
    layout = next
    layoutWidth = width
    layoutHeight = height
    content.layout = next
    overlay.layout = next
    content.invalidate()
    overlay.invalidate()
    if (reportedPlot == next.plot) return
    reportedPlot = RectF(next.plot)
    val d = density
    val plot = RectF(next.plot.left / d, next.plot.top / d, next.plot.right / d, next.plot.bottom / d)
    lastPlot = Triple(width / d, height / d, plot)
    // After this layout pass, once: an animated resize reports its final size, not every frame.
    if (plotReportPending) return
    plotReportPending = true
    post {
      plotReportPending = false
      reportPlot()
    }
  }

  /** Sends the last plot rectangle again, e.g. once JavaScript has attached its listener. */
  fun reportPlot() {
    val (w, h, plot) = lastPlot ?: return
    onPlotLayout?.invoke(w, h, plot)
  }

  private fun reduceMotion(): Boolean =
    Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

  private fun startAnimation() {
    if (animating) return
    animating = true
    lastStep = System.nanoTime()
    postOnAnimation(frame)
  }

  private val frame: Runnable = object : Runnable {
    override fun run() {
      val now = System.nanoTime()
      val running = content.animator.tick(now)
      val moving = stepWindow(now)
      content.invalidate()
      if ((running || moving) && isAttachedToWindow) postOnAnimation(this) else animating = false
    }
  }

  // MARK: Viewport

  /**
   * Takes the scene's window when JavaScript moved it (a new revision); otherwise native keeps the
   * window the user zoomed or scrolled to.
   */
  private fun adoptViewport(viewport: ChartViewport?, animated: Boolean) {
    if (viewport == null) {
      window = ChartWindow.full
      windowRevision = null
      velocity = 0.0
      windowAnimation = null
      return
    }
    if (windowRevision != viewport.revision) {
      val first = windowRevision == null
      windowRevision = viewport.revision
      val requested = ChartWindow(viewport.axis, viewport.start, viewport.end)
      val target = clamped(requested)
      if (!first && (pinching || scrolling || (abs(target.start - window.start) < 1e-9 && abs(target.end - window.end) < 1e-9))) {
        // The window is already there, or the user is moving it: the fingers win.
        window = clamped(window.copy(axis = viewport.axis))
        return
      }
      velocity = 0.0
      reportedWindow = target
      if (first || !animated) {
        window = target
        windowAnimation = null
      } else {
        windowAnimation = Triple(window, target, System.nanoTime())
        startAnimation()
      }
      // JavaScript keeps the window it asked for unless told it was clamped.
      if (abs(target.start - requested.start) > 1e-9 || abs(target.end - requested.end) > 1e-9) onViewportChange?.invoke(target.start, target.end)
    } else {
      window = clamped(window.copy(axis = viewport.axis))
    }
  }

  private fun clamped(w: ChartWindow): ChartWindow {
    val minSpan = (scene.viewport?.minSpan ?: 0.01).coerceIn(1e-4, 1.0)
    val span = (w.end - w.start).coerceIn(minSpan, 1.0)
    val start = w.start.coerceIn(0.0, 1 - span)
    return ChartWindow(w.axis, start, start + span)
  }

  private val zoomed get() = window.span < 0.9999
  private val scrolls get() = scene.viewport?.scrollable == true && zoomed

  private fun setWindow(next: ChartWindow) {
    val w = clamped(next)
    if (w == window) return
    window = w
    updateLayout(remeasure = false)
    if (reportedWindow == w) return
    reportedWindow = w
    onViewportChange?.invoke(w.start, w.end)
  }

  /** Advances a fling or a double-tap animation. Returns whether the window still moves. */
  private fun stepWindow(now: Long): Boolean {
    windowAnimation?.let { (from, to, start) ->
      val t = ((now - start) / 1e9 / 0.3).coerceIn(0.0, 1.0)
      val e = 1 - (1 - t).pow(3)
      setWindow(ChartWindow(to.axis, from.start + (to.start - from.start) * e, from.end + (to.end - from.end) * e))
      if (t >= 1) windowAnimation = null
      lastStep = now
      return windowAnimation != null
    }
    if (velocity == 0.0) return false
    val dt = ((now - lastStep) / 1e9).coerceIn(0.0, 0.05)
    lastStep = now
    val span = window.span
    val start = window.start + velocity * dt
    // Android's fling friction, close to UIScrollView's 0.998 per millisecond.
    velocity *= 0.998.pow(dt * 1000)
    setWindow(ChartWindow(window.axis, start, start + span))
    if (window.start <= 0 || window.end >= 1 || abs(velocity) < span * 0.02) velocity = 0.0
    return velocity != 0.0
  }

  // MARK: Touch

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    observeTouch?.invoke(event)
    return super.dispatchTouchEvent(event)
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (!isEnabled) return false
    val interaction = scene.interaction
    val viewport = scene.viewport
    if (interaction.mode == "none" && viewport == null) return false
    tracker = (tracker ?: VelocityTracker.obtain()).also { it.addMovement(event) }
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downX = event.x
        downY = event.y
        tracking = true
        active = false
        moved = false
        scrolling = false
        pinching = false
        ranging = false
        velocity = 0.0
        windowAnimation = null
        // Claim the gesture before a horizontal parent can intercept it; released on an off-axis drag.
        if (interaction.activation == "pan" || scrolls) parent?.requestDisallowInterceptTouchEvent(true)
        if (interaction.mode != "none") {
          if (interaction.activation == "immediate" && !scrolls) activate.run() else postDelayed(activate, interaction.longPressMs.toLong())
        }
        return true
      }
      MotionEvent.ACTION_POINTER_DOWN -> {
        removeCallbacks(activate)
        if (event.pointerCount == 2 && viewport?.zoomable == true) {
          startPinch(event)
          return true
        }
        if (event.pointerCount == 2 && viewport?.zoomable != true && interaction.range && (interaction.mode == "x" || interaction.mode == "y")) {
          ranging = true
          active = false
          parent?.requestDisallowInterceptTouchEvent(true)
          if (slot >= 0) setSlot(-1)
          updateRange(event)
        }
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        if (pinching) {
          movePinch(event)
          return true
        }
        if (ranging) {
          updateRange(event)
          return true
        }
        if (!tracking) return false
        val dx = event.x - downX
        val dy = event.y - downY
        if (!moved && (abs(dx) > slop || abs(dy) > slop)) {
          moved = true
          if (!active) {
            removeCallbacks(activate)
            val alongWindow = if (window.axis == "y") abs(dy) > abs(dx) else abs(dx) > abs(dy)
            val alongAxis = when (interaction.mode) {
              "x" -> abs(dx) > abs(dy)
              "y" -> abs(dy) > abs(dx)
              else -> true
            }
            when {
              scrolls && alongWindow -> {
                scrolling = true
                scrollStart = window
                if (!interaction.persist) setSlot(-1)
                parent?.requestDisallowInterceptTouchEvent(true)
              }
              interaction.mode != "none" && interaction.activation == "pan" && alongAxis && !scrolls -> {
                active = true
                parent?.requestDisallowInterceptTouchEvent(true)
              }
              else -> {
                // Not ours: let the parent scroll.
                tracking = false
                parent?.requestDisallowInterceptTouchEvent(false)
                return false
              }
            }
          }
        }
        if (scrolling) scrollBy(event)
        if (active) setSlot(slotAt(event.x, event.y))
        return true
      }
      MotionEvent.ACTION_POINTER_UP -> {
        // One finger left after a pinch: it neither scrolls nor scrubs until the next touch.
        if (pinching) {
          tracking = false
          return true
        }
        if (ranging) {
          setRange(null)
          ranging = false
          tracking = false
        }
        return true
      }
      MotionEvent.ACTION_UP -> {
        removeCallbacks(activate)
        if (scrolling) fling()
        val wasTap = tracking && !active && !moved && !pinching && !scrolling
        if (wasTap) handleTap(event)
        else if (active && !interaction.persist) setSlot(-1)
        endTouch()
        return true
      }
      MotionEvent.ACTION_CANCEL -> {
        removeCallbacks(activate)
        if (ranging) setRange(null)
        if (active && !interaction.persist) setSlot(-1)
        endTouch()
        return true
      }
    }
    return false
  }

  private fun endTouch() {
    tracking = false
    active = false
    scrolling = false
    pinching = false
    ranging = false
    tracker?.recycle()
    tracker = null
    parent?.requestDisallowInterceptTouchEvent(false)
  }

  private fun scrollBy(event: MotionEvent) {
    val layout = layout ?: return
    val vertical = window.axis == "y"
    val length = max(1f, if (vertical) layout.plot.height() else layout.plot.width()).toDouble()
    val sign = if (vertical) 1.0 else if (layout.rtl) 1.0 else -1.0
    val delta = sign * (if (vertical) event.y - downY else event.x - downX) / length * scrollStart.span
    setWindow(ChartWindow(window.axis, scrollStart.start + delta, scrollStart.end + delta))
  }

  private fun fling() {
    val layout = layout ?: return
    val tracker = tracker ?: return
    tracker.computeCurrentVelocity(1000)
    val vertical = window.axis == "y"
    val length = max(1f, if (vertical) layout.plot.height() else layout.plot.width()).toDouble()
    val sign = if (vertical) 1.0 else if (layout.rtl) 1.0 else -1.0
    val v = if (vertical) tracker.yVelocity else tracker.xVelocity
    if (abs(v) < config.scaledMinimumFlingVelocity) return
    velocity = sign * v / length * window.span
    startAnimation()
  }

  private fun handleTap(event: MotionEvent) {
    val interaction = scene.interaction
    val now = event.eventTime
    val doubleTaps = scene.viewport?.doubleTapReset == true && zoomed
    if (doubleTaps && now - lastTapTime < ViewConfiguration.getDoubleTapTimeout() &&
      abs(event.x - lastTapX) < slop * 2 && abs(event.y - lastTapY) < slop * 2
    ) {
      pendingTap?.let { removeCallbacks(it) }
      pendingTap = null
      lastTapTime = 0
      velocity = 0.0
      windowAnimation = Triple(window, ChartWindow(window.axis, 0.0, 1.0), System.nanoTime())
      startAnimation()
      return
    }
    lastTapTime = now
    lastTapX = event.x
    lastTapY = event.y
    val toggles = interaction.mode == "sector" || interaction.mode == "xy"
    // As on iOS: a tap selects only when the selection stays (or on a pie).
    if (!(interaction.persist || interaction.mode == "sector") || interaction.mode == "none") return
    val x = event.x
    val y = event.y
    val select = Runnable {
      pendingTap = null
      val next = slotAt(x, y)
      setSlot(if (next == slot && toggles) -1 else next)
      performClick()
    }
    // A second tap may follow to zoom out: wait for it before selecting.
    if (doubleTaps) {
      pendingTap = select
      postDelayed(select, ViewConfiguration.getDoubleTapTimeout().toLong())
    } else {
      select.run()
    }
  }

  override fun performClick(): Boolean {
    super.performClick()
    return true
  }

  private fun updateRange(event: MotionEvent) {
    if (event.pointerCount < 2) return
    val a = slotAt(event.getX(0), event.getY(0))
    val b = slotAt(event.getX(1), event.getY(1))
    if (a < 0 || b < 0) return
    setRange(min(a, b) to max(a, b))
  }

  private fun setRange(next: Pair<Int, Int>?) {
    if (next == range) return
    range = next
    overlay.range = next
    overlay.callout = null
    overlay.invalidate()
    if (next != null && scene.interaction.haptics) haptic()
    onRangeSelectionChange?.invoke(next?.first ?: -1, next?.second ?: -1)
  }

  private fun haptic() {
    performHapticFeedback(if (Build.VERSION.SDK_INT >= 34) HapticFeedbackConstants.SEGMENT_TICK else HapticFeedbackConstants.CLOCK_TICK)
  }

  private fun setSlot(next: Int) {
    if (next == slot) return
    slot = next
    overlay.slot = next
    if (next < 0) {
      overlay.callout = null
      spokenValue = null
    }
    overlay.invalidate()
    if (next >= 0 && scene.interaction.haptics) haptic()
    val anchor = if (next >= 0) overlay.anchor(next) else PointF()
    // JavaScript answers with `setAccessibilityValue` before this returns.
    onSelectionChange?.invoke(next, PointF(anchor.x / density, anchor.y / density))
    val value = if (next >= 0) spokenValue else null
    // TalkBack reads a focused view's new state description on its own.
    if (Build.VERSION.SDK_INT >= 30) {
      stateDescription = value
    } else if (value != null && isAccessibilityFocused) {
      @Suppress("DEPRECATION")
      announceForAccessibility(value)
    }
  }

  private fun slotAt(x: Float, y: Float): Int {
    val layout = layout ?: return -1
    val interaction = scene.interaction
    when (interaction.mode) {
      "x", "y" -> {
        val range = interaction.positions ?: return -1
        val target = if (interaction.mode == "x") layout.normalizedX(x) else layout.normalizedY(y)
        var best = -1
        var bestDistance = Double.POSITIVE_INFINITY
        for (k in 0 until range.length) {
          val p = range.at(geometry, k) ?: break
          val distance = abs(p - target)
          if (distance < bestDistance) {
            bestDistance = distance
            best = k
          }
        }
        return best
      }
      "xy" -> {
        val xs = interaction.positions ?: return -1
        val ys = interaction.positions2 ?: return -1
        val limit = interaction.maxDistance.toFloat() * layout.density
        var best = -1
        var bestDistance = limit * limit
        for (k in 0 until min(xs.length, ys.length)) {
          val px = layout.x(xs.at(geometry, k) ?: break)
          val py = layout.y(ys.at(geometry, k) ?: break)
          if (px < layout.plot.left - 1 || px > layout.plot.right + 1) continue
          val distance = (px - x) * (px - x) + (py - y) * (py - y)
          if (distance < bestDistance) {
            bestDistance = distance
            best = k
          }
        }
        return best
      }
      "sector" -> {
        val angles = interaction.sectorAngles ?: return -1
        val sq = layout.square
        val dx = (x - sq.centerX()).toDouble()
        val dy = (y - sq.centerY()).toDouble()
        val radius = sqrt(dx * dx + dy * dy) / maxOf(1.0, sq.width() / 2.0)
        if (radius > interaction.sectorOuter * 1.15 || radius < interaction.sectorInner * 0.85) return -1
        val count = angles.length / 2
        val start = angles.at(geometry, 0) ?: return -1
        if (!start.isFinite() || abs(start) >= 1e6) return -1
        // The touch angle in [start, start + 2π).
        var angle = (atan2(dx, -dy) - start).rem(2 * Math.PI)
        if (angle < 0) angle += 2 * Math.PI
        angle += start
        for (k in 0 until count) {
          val a = angles.at(geometry, k * 2) ?: break
          val b = angles.at(geometry, k * 2 + 1) ?: break
          if (angle >= a && angle < b) return k
        }
        return -1
      }
      else -> return -1
    }
  }

  // MARK: Accessibility: TalkBack steps through values like a slider (volume keys / swipes).

  override fun getAccessibilityClassName(): CharSequence =
    if (scene.valueCount > 0) "android.widget.SeekBar" else "android.view.View"

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    val count = scene.valueCount
    if (count == 0) return
    info.isScrollable = true
    val type = AccessibilityNodeInfo.RangeInfo.RANGE_TYPE_INT
    info.rangeInfo = if (Build.VERSION.SDK_INT >= 36) {
      AccessibilityNodeInfo.RangeInfo(type, 0f, (count - 1).toFloat(), max(0, slot).toFloat())
    } else {
      @Suppress("DEPRECATION")
      AccessibilityNodeInfo.RangeInfo.obtain(type, 0f, (count - 1).toFloat(), max(0, slot).toFloat())
    }
    if (slot < count - 1) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
    if (slot > 0 || slot < 0) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
  }

  override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
    val count = scene.valueCount
    if (count > 0) {
      when (action) {
        AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> {
          setSlot(min(count - 1, slot + 1))
          return true
        }
        AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> {
          setSlot(max(0, if (slot < 0) 0 else slot - 1))
          return true
        }
      }
    }
    return super.performAccessibilityAction(action, arguments)
  }
}
