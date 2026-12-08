internal import Accessibility
internal import UIKit

/// The chart's view: draws the scene, animates between scenes, and turns touches into a selected
/// datum. Everything runs on the main thread; nothing calls JavaScript per frame.
final class ChartCanvasView: UIView, UIGestureRecognizerDelegate, AXChart {
  /// Plot rectangle changes: (width, height, plotX, plotY, plotWidth, plotHeight).
  var onPlotLayout: ((CGRect, CGRect) -> Void)?
  /// Selection changes: slot (-1 when cleared) and the anchor point.
  var onSelectionChange: ((Int, CGPoint) -> Void)?
  /// Two-finger range changes: first and last slot, both -1 when it ends.
  var onRangeSelectionChange: ((Int, Int) -> Void)?
  /// Zoom and scroll changes: the visible window along the viewport's axis.
  var onViewportChange: ((Double, Double) -> Void)?

  private(set) var scene: ChartSceneModel = .empty
  private var geometry: [Double] = []
  private var layout: ChartLayout?
  /// The bounds `layout` was made for.
  private var layoutBounds: CGRect = .zero
  /// The measured labels of the current scene; a new window only places them again.
  private var measured: ChartMeasure?
  /// Text size multiplier from Dynamic Type (see `ChartStyle.fontScale`).
  private var fontScale: CGFloat = 1
  private var animator = ChartAnimator()
  private var displayLink: CADisplayLink?
  private let overlay = ChartOverlayView(frame: .zero)
  private var reportedPlot: CGRect?
  private var slot = -1
  /// What VoiceOver says for the selected slot, from JavaScript.
  private var spokenValue: String?
  private let haptics = UISelectionFeedbackGenerator()
  private lazy var pan = UIPanGestureRecognizer(target: self, action: #selector(handleTouch(_:)))
  private lazy var press = UILongPressGestureRecognizer(target: self, action: #selector(handleTouch(_:)))
  private lazy var tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
  private lazy var pinch = UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:)))
  private lazy var scroll = UIPanGestureRecognizer(target: self, action: #selector(handleScroll(_:)))
  private lazy var doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap(_:)))
  private lazy var rangePress = UILongPressGestureRecognizer(target: self, action: #selector(handleRange(_:)))

  // Viewport: the visible window, and its motion after a fling or a double tap.
  private var visible = ChartWindow.full
  private var windowRevision: Double?
  private var reportedWindow: ChartWindow?
  private var velocity = 0.0
  private var windowAnimation: (from: ChartWindow, to: ChartWindow, start: CFTimeInterval)?
  private var lastStep: CFTimeInterval = 0
  private var pinchStart: (window: ChartWindow, focus: Double)?
  private var scrollStart = ChartWindow.full
  private var range: (Int, Int)?

  /// Built when VoiceOver asks for it (Audio Graphs), not with every scene: a zoomed chart gets a
  /// new scene on every scroll frame.
  var accessibilityChartDescriptor: AXChartDescriptor? {
    get {
      if let descriptor = chartDescriptor { return descriptor }
      guard let a11y = scene.accessibility else { return nil }
      let made = ChartAccessibilityDescriptor.make(a11y, geometry: geometry)
      chartDescriptor = made
      return made
    }
    set { chartDescriptor = newValue }
  }
  private var chartDescriptor: AXChartDescriptor?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    contentMode = .redraw
    clipsToBounds = false
    layer.drawsAsynchronously = true
    addSubview(overlay)
    for recognizer in [pan, press, tap, pinch, scroll, doubleTap, rangePress] as [UIGestureRecognizer] {
      recognizer.delegate = self
      recognizer.isEnabled = false
      addGestureRecognizer(recognizer)
    }
    press.allowableMovement = 12
    pan.maximumNumberOfTouches = 1
    scroll.maximumNumberOfTouches = 1
    doubleTap.numberOfTapsRequired = 2
    tap.require(toFail: doubleTap)
    rangePress.numberOfTouchesRequired = 2
    rangePress.minimumPressDuration = 0.05
    rangePress.allowableMovement = .greatestFiniteMagnitude
    isAccessibilityElement = true
    // Dynamic Type: lay the text out again at the new size.
    if #available(iOS 17.0, *) {
      registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: ChartCanvasView, _: UITraitCollection) in
        view.updateFontScale()
      }
    } else {
      NotificationCenter.default.addObserver(
        self, selector: #selector(contentSizeCategoryDidChange), name: UIContentSizeCategory.didChangeNotification, object: nil)
    }
  }

  @objc private func contentSizeCategoryDidChange() {
    // Trait collections update after the notification is posted.
    DispatchQueue.main.async { [weak self] in self?.updateFontScale() }
  }

  private func updateFontScale() {
    let next = ChartStyle.fontScale(for: traitCollection, enabled: scene.fontScaling)
    guard next != fontScale else { return }
    fontScale = next
    updateLayout()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  // MARK: Scene

  func setScene(_ newScene: ChartSceneModel, geometry newGeometry: [Double]) {
    let animated = window != nil && !UIAccessibility.isReduceMotionEnabled && newScene.animation.duration > 0
    animator.setScene(newScene, geometry: newGeometry, now: CACurrentMediaTime(), animated: animated)
    scene = newScene
    geometry = newGeometry
    fontScale = ChartStyle.fontScale(for: traitCollection, enabled: newScene.fontScaling)
    adoptViewport(newScene.viewport, animated: animated)
    updateLayout()
    configureInteraction()
    updateAccessibility()
    let positions = slotCount
    if slot >= positions { setSlot(-1, notify: true) } else if slot >= 0 { updateAccessibilityValue() }
    if let (a, b) = range, max(a, b) >= positions || !newScene.interaction.range { setRange(nil) }
    overlay.scene = newScene
    overlay.geometry = newGeometry
    overlay.sliceColors = newScene.layers.compactMap { layer -> ChartColor? in
      guard layer.kind == "path", case .solid(let color)? = layer.fill else { return nil }
      return color
    }
    overlay.setNeedsDisplay()
    setNeedsDisplay()
    if animator.isRunning { startDisplayLink() }
  }

  func setCallout(_ content: ChartCalloutContent?) {
    overlay.callout = content
    overlay.setNeedsDisplay()
  }

  func select(_ index: Int) {
    setSlot(index >= 0 && index < slotCount ? index : -1, notify: true)
  }

  /// Number of selectable slots in the current scene.
  private var slotCount: Int {
    scene.interaction.positions?.length ?? scene.interaction.sector.map { $0.angles.length / 2 } ?? 0
  }

  /// Drops the scene and stops the frame clock; the view is being released.
  func teardown() {
    stopDisplayLink()
    velocity = 0
    windowAnimation = nil
    onPlotLayout = nil
    onSelectionChange = nil
    onRangeSelectionChange = nil
    onViewportChange = nil
    animator = ChartAnimator()
    scene = .empty
    geometry = []
    overlay.scene = .empty
    overlay.geometry = []
  }

  /// Lays out the current scene now and returns its bounds and plot rectangle.
  func measure() -> (CGRect, CGRect)? {
    guard bounds.width > 0, bounds.height > 0 else { return nil }
    // `setScene` has just laid the scene out for these bounds: no second layout.
    if let layout, layoutBounds == bounds { return (bounds, layout.plotRect) }
    let next = ChartLayout.measure(scene: scene, geometry: geometry, bounds: bounds, fontScale: fontScale)
    return (bounds, next.plotRect)
  }

  // MARK: Layout and drawing

  override func layoutSubviews() {
    super.layoutSubviews()
    overlay.frame = bounds
    updateLayout(remeasure: false)
  }

  /// Lays the scene out again. `remeasure: false` keeps the measured labels and only places them
  /// for the visible window: a scroll or pinch frame between two scenes.
  private func updateLayout(remeasure: Bool = true) {
    let measure: ChartMeasure
    if !remeasure, let measured, measured.bounds == bounds {
      measure = measured
    } else {
      measure = ChartLayout.measure(scene: scene, geometry: geometry, bounds: bounds, fontScale: fontScale)
      measured = measure
    }
    let next = ChartLayout.place(measure, window: visible)
    layout = next
    layoutBounds = bounds
    overlay.layout = next
    overlay.setNeedsDisplay()
    setNeedsDisplay()
    guard bounds.width > 0, bounds.height > 0, reportedPlot != next.plotRect else { return }
    reportedPlot = next.plotRect
    let size = bounds
    let plot = next.plotRect
    // Reported after this layout pass: JavaScript re-renders with the new size, and a render
    // inside UIKit's layout pass would lay the view out again while it is being laid out.
    DispatchQueue.main.async { [weak self] in self?.onPlotLayout?(size, plot) }
  }

  /// Sends the last plot rectangle again, e.g. once JavaScript has attached its listener.
  func reportPlot() {
    guard let plot = reportedPlot, bounds.width > 0 else { return }
    onPlotLayout?(bounds, plot)
  }

  override func draw(_ rect: CGRect) {
    guard let layout, let context = UIGraphicsGetCurrentContext() else { return }
    ChartPainter.draw(in: context, layout: layout, scene: scene, geometry: geometry, layers: animator.drawnLayers())
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { stopDisplayLink() } else if animator.isRunning || velocity != 0 || windowAnimation != nil { startDisplayLink() }
  }

  private func startDisplayLink() {
    guard displayLink == nil, window != nil else { return }
    let link = CADisplayLink(target: ChartDisplayLinkTarget(self), selector: #selector(ChartDisplayLinkTarget.step(_:)))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    displayLink = link
  }

  private func stopDisplayLink() {
    displayLink?.invalidate()
    displayLink = nil
  }

  fileprivate func step() {
    let now = CACurrentMediaTime()
    let animating = animator.tick(now: now)
    let moving = stepWindow(now: now)
    if !animating, !moving { stopDisplayLink() }
    setNeedsDisplay()
  }

  // MARK: Viewport

  /// Takes the scene's window when JavaScript moved it (a new revision); otherwise native keeps
  /// the window the user zoomed or scrolled to.
  private func adoptViewport(_ viewport: ChartViewport?, animated: Bool) {
    guard let viewport else {
      visible = .full
      windowRevision = nil
      velocity = 0
      windowAnimation = nil
      updateRecognizers()
      return
    }
    visible.axis = viewport.axis
    if windowRevision != viewport.revision {
      let first = windowRevision == nil
      windowRevision = viewport.revision
      let requested = ChartWindow(axis: viewport.axis, start: viewport.start, end: viewport.end)
      let target = clamped(requested)
      let gesture = pinchStart != nil || scroll.state == .began || scroll.state == .changed
      if !first, gesture || (abs(target.start - visible.start) < 1e-9 && abs(target.end - visible.end) < 1e-9) {
        // The window is already there, or the user is moving it: the fingers win.
        visible = clamped(visible)
      } else {
        velocity = 0
        if first || !animated {
          visible = target
          windowAnimation = nil
        } else {
          windowAnimation = (visible, target, CACurrentMediaTime())
          startDisplayLink()
        }
        reportedWindow = target
        // JavaScript keeps the window it asked for unless told it was clamped.
        if abs(target.start - requested.start) > 1e-9 || abs(target.end - requested.end) > 1e-9 { onViewportChange?(target.start, target.end) }
      }
    } else {
      visible = clamped(visible)
    }
    updateRecognizers()
  }

  private func clamped(_ w: ChartWindow) -> ChartWindow {
    let minSpan = min(1, max(1e-4, scene.viewport?.minSpan ?? 0.01))
    let span = min(1, max(minSpan, w.end - w.start))
    let start = min(max(0, w.start), 1 - span)
    return ChartWindow(axis: w.axis, start: start, end: start + span)
  }

  private func setWindow(_ next: ChartWindow) {
    let w = clamped(next)
    guard w != visible else { return }
    let wasZoomed = visible.span < 0.9999
    visible = w
    updateLayout(remeasure: false)
    if wasZoomed != (w.span < 0.9999) { updateRecognizers() }
    guard reportedWindow != w else { return }
    reportedWindow = w
    onViewportChange?(w.start, w.end)
  }

  /// Advances a fling or a double-tap animation. Returns whether the window still moves.
  private func stepWindow(now: CFTimeInterval) -> Bool {
    if let animation = windowAnimation {
      let t = min(1, (now - animation.start) / 0.3)
      let e = 1 - pow(1 - t, 3)
      setWindow(
        ChartWindow(
          axis: animation.to.axis, start: animation.from.start + (animation.to.start - animation.from.start) * e,
          end: animation.from.end + (animation.to.end - animation.from.end) * e))
      if t >= 1 { windowAnimation = nil }
      lastStep = now
      return windowAnimation != nil
    }
    guard velocity != 0 else { return false }
    let dt = min(0.05, max(0, now - lastStep))
    lastStep = now
    let span = visible.span
    let start = visible.start + velocity * dt
    // UIScrollView's normal deceleration: 0.998 per millisecond.
    velocity *= pow(0.998, dt * 1000)
    setWindow(ChartWindow(axis: visible.axis, start: start, end: start + span))
    if visible.start <= 0 || visible.end >= 1 || abs(velocity) < span * 0.02 { velocity = 0 }
    return velocity != 0
  }

  @objc private func handlePinch(_ recognizer: UIPinchGestureRecognizer) {
    guard let layout else { return }
    switch recognizer.state {
    case .began:
      velocity = 0
      windowAnimation = nil
      setSlot(-1, notify: true)
      let fraction = layout.windowFraction(at: recognizer.location(in: self))
      pinchStart = (visible, visible.start + fraction * visible.span)
    case .changed:
      guard let start = pinchStart else { return }
      let minSpan = scene.viewport?.minSpan ?? 0.01
      let span = min(1, max(minSpan, start.window.span / Double(max(0.01, recognizer.scale))))
      // The data under the fingers stays under them, also when they move together.
      let fraction = layout.windowFraction(at: recognizer.location(in: self))
      let from = start.focus - fraction * span
      setWindow(ChartWindow(axis: visible.axis, start: from, end: from + span))
    default:
      pinchStart = nil
    }
  }

  @objc private func handleScroll(_ recognizer: UIPanGestureRecognizer) {
    guard let layout else { return }
    let plot = layout.plotRect
    let vertical = visible.axis == "y"
    let length = Double(max(1, vertical ? plot.height : plot.width))
    let sign: Double = vertical ? 1 : (layout.rtl ? 1 : -1)
    switch recognizer.state {
    case .began:
      velocity = 0
      windowAnimation = nil
      scrollStart = visible
      if !scene.interaction.persist { setSlot(-1, notify: true) }
    case .changed:
      let t = recognizer.translation(in: self)
      let delta = sign * Double(vertical ? t.y : t.x) / length * scrollStart.span
      setWindow(ChartWindow(axis: visible.axis, start: scrollStart.start + delta, end: scrollStart.end + delta))
    case .ended:
      let v = recognizer.velocity(in: self)
      velocity = sign * Double(vertical ? v.y : v.x) / length * visible.span
      lastStep = CACurrentMediaTime()
      if velocity != 0 { startDisplayLink() }
    default:
      break
    }
  }

  @objc private func handleDoubleTap(_ recognizer: UITapGestureRecognizer) {
    velocity = 0
    windowAnimation = (visible, ChartWindow(axis: visible.axis, start: 0, end: 1), CACurrentMediaTime())
    startDisplayLink()
  }

  // MARK: Range selection

  @objc private func handleRange(_ recognizer: UILongPressGestureRecognizer) {
    switch recognizer.state {
    case .began, .changed:
      guard recognizer.numberOfTouches >= 2 else { return }
      if slot >= 0 { setSlot(-1, notify: true) }
      let a = slotAt(recognizer.location(ofTouch: 0, in: self))
      let b = slotAt(recognizer.location(ofTouch: 1, in: self))
      guard a >= 0, b >= 0 else { return }
      setRange((min(a, b), max(a, b)))
    default:
      setRange(nil)
    }
  }

  private func setRange(_ next: (Int, Int)?) {
    if next?.0 == range?.0, next?.1 == range?.1 { return }
    range = next
    overlay.range = next
    overlay.callout = nil
    overlay.setNeedsDisplay()
    if next != nil, scene.interaction.haptics { haptics.selectionChanged() }
    onRangeSelectionChange?(next?.0 ?? -1, next?.1 ?? -1)
  }

  // MARK: Interaction

  private func configureInteraction() {
    updateRecognizers()
    if scene.interaction.mode == "none", slot >= 0 { setSlot(-1, notify: true) }
  }

  /// Which gestures run depends on the scene and on whether the chart is zoomed in: zoomed in, a
  /// drag scrolls and scrubbing needs a press.
  private func updateRecognizers() {
    let interaction = scene.interaction
    let enabled = interaction.mode != "none"
    let viewport = scene.viewport
    let scrolls = viewport?.scrollable == true && visible.span < 0.9999
    pan.isEnabled = enabled && interaction.activation == "pan" && !scrolls
    press.isEnabled = enabled
    press.minimumPressDuration = interaction.activation == "immediate" && !scrolls ? 0 : interaction.longPressMs / 1000
    tap.isEnabled = enabled && (interaction.persist || interaction.mode == "sector")
    pinch.isEnabled = viewport?.zoomable == true
    scroll.isEnabled = scrolls
    doubleTap.isEnabled = viewport?.doubleTapReset == true && visible.span < 0.9999
    rangePress.isEnabled = enabled && interaction.range && viewport?.zoomable != true && (interaction.mode == "x" || interaction.mode == "y")
  }

  override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    if recognizer === scroll {
      let velocity = scroll.velocity(in: self)
      return visible.axis == "y" ? abs(velocity.y) > abs(velocity.x) : abs(velocity.x) > abs(velocity.y)
    }
    guard recognizer === pan else { return super.gestureRecognizerShouldBegin(recognizer) }
    // Only drags along the chart's axis start scrubbing, so a scroll view around the chart still
    // scrolls the other way.
    let velocity = pan.velocity(in: self)
    switch scene.interaction.mode {
    case "x": return abs(velocity.x) > abs(velocity.y)
    case "y": return abs(velocity.y) > abs(velocity.x)
    default: return true
    }
  }

  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    // The long press and the pan both scrub; whichever starts first wins, the other may follow.
    let scrub: [UIGestureRecognizer] = [pan, press]
    if scrub.contains(where: { $0 === recognizer }), scrub.contains(where: { $0 === other }) { return true }
    // Two fingers start a range while one is scrubbing; the page does not scroll meanwhile.
    if recognizer === rangePress || other === rangePress { return other.view === self && recognizer.view === self }
    return false
  }

  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    // A parent scroll view waits for the chart's own scrolling. Not for the pinch: with one finger
    // down it stays possible until the finger lifts, so the page would never scroll from the chart.
    // A pinch that begins wins over a scroll view that has not started yet.
    guard recognizer === scroll else { return false }
    return other.view !== self && other is UIPanGestureRecognizer && other.view is UIScrollView
  }

  @objc private func handleTouch(_ recognizer: UIGestureRecognizer) {
    if range != nil { return }
    switch recognizer.state {
    case .began, .changed:
      setSlot(slotAt(recognizer.location(in: self)), notify: true)
    case .ended, .cancelled, .failed:
      // The other recognizer may still be tracking the same finger.
      let other: UIGestureRecognizer = recognizer === pan ? press : pan
      let otherActive = other.state == .began || other.state == .changed
      if !scene.interaction.persist, !otherActive { setSlot(-1, notify: true) }
    default:
      break
    }
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    let next = slotAt(recognizer.location(in: self))
    let toggles = scene.interaction.mode == "sector" || scene.interaction.mode == "xy"
    setSlot(next == slot && toggles ? -1 : next, notify: true)
  }

  private func setSlot(_ next: Int, notify: Bool) {
    guard next != slot else { return }
    slot = next
    overlay.slot = next
    if next < 0 {
      overlay.callout = nil
      spokenValue = nil
    }
    overlay.setNeedsDisplay()
    if next >= 0, scene.interaction.haptics { haptics.selectionChanged() }
    if notify { onSelectionChange?(next, next >= 0 ? overlay.anchor(of: next) : .zero) }
    updateAccessibilityValue()
  }

  /// The spoken value of the selected slot. JavaScript sets it from `onSelectionChange`, and again
  /// when a new scene changes the selected datum.
  func setAccessibilityValue(_ value: String?) {
    spokenValue = value
    updateAccessibilityValue()
  }

  private func updateAccessibilityValue() {
    accessibilityValue = slot >= 0 ? spokenValue : nil
  }

  /// The slot under a touch, or -1.
  private func slotAt(_ point: CGPoint) -> Int {
    guard let layout else { return -1 }
    let interaction = scene.interaction
    switch interaction.mode {
    case "x", "y":
      guard let range = interaction.positions else { return -1 }
      let target = interaction.mode == "x" ? layout.normalizedX(point.x) : layout.normalizedY(point.y)
      var best = -1
      var bestDistance = Double.infinity
      for k in 0..<range.length {
        let i = range.offset + k
        guard i < geometry.count else { break }
        let distance = abs(geometry[i] - target)
        if distance < bestDistance {
          bestDistance = distance
          best = k
        }
      }
      return best
    case "xy":
      guard let xs = interaction.positions, let ys = interaction.positions2 else { return -1 }
      let limit = CGFloat(interaction.maxDistance ?? 32)
      var best = -1
      var bestDistance = limit * limit
      for k in 0..<min(xs.length, ys.length) {
        let i = xs.offset + k
        let j = ys.offset + k
        guard i < geometry.count, j < geometry.count else { break }
        let p = layout.point(geometry[i], geometry[j], in: layout.plotRect)
        guard p.x >= layout.plotRect.minX - 1, p.x <= layout.plotRect.maxX + 1 else { continue }
        let dx = p.x - point.x
        let dy = p.y - point.y
        let distance = dx * dx + dy * dy
        if distance < bestDistance {
          bestDistance = distance
          best = k
        }
      }
      return best
    case "sector":
      guard let sector = interaction.sector else { return -1 }
      let square = layout.squareRect
      let dx = Double(point.x - square.midX)
      let dy = Double(point.y - square.midY)
      let radius = sqrt(dx * dx + dy * dy) / Double(max(1, square.width / 2))
      guard radius <= sector.outer * 1.15, radius >= sector.inner * 0.85 else { return -1 }
      let count = sector.angles.length / 2
      guard count > 0, sector.angles.offset + 1 < geometry.count else { return -1 }
      let start = geometry[sector.angles.offset]
      guard start.isFinite, abs(start) < 1e6 else { return -1 }
      // The touch angle in [start, start + 2π).
      var angle = (atan2(dx, -dy) - start).truncatingRemainder(dividingBy: 2 * .pi)
      if angle < 0 { angle += 2 * .pi }
      angle += start
      for k in 0..<count {
        let i = sector.angles.offset + k * 2
        guard i + 1 < geometry.count else { break }
        if angle >= geometry[i], angle < geometry[i + 1] { return k }
      }
      return -1
    default:
      return -1
    }
  }

  // MARK: Accessibility

  private func updateAccessibility() {
    guard let a11y = scene.accessibility else {
      accessibilityLabel = nil
      accessibilityHint = nil
      accessibilityTraits = [.image]
      accessibilityChartDescriptor = nil
      return
    }
    accessibilityLabel = a11y.label
    accessibilityHint = a11y.summary
    accessibilityTraits = a11y.valueCount > 0 ? [.adjustable, .image] : [.image]
    chartDescriptor = nil
  }

  override func accessibilityIncrement() {
    let count = scene.accessibility?.valueCount ?? 0
    guard count > 0 else { return }
    setSlot(min(count - 1, slot + 1), notify: true)
  }

  override func accessibilityDecrement() {
    let count = scene.accessibility?.valueCount ?? 0
    guard count > 0 else { return }
    setSlot(max(0, slot < 0 ? 0 : slot - 1), notify: true)
  }
}

/// Breaks the retain cycle between `CADisplayLink` and the view.
private final class ChartDisplayLinkTarget: NSObject {
  weak var view: ChartCanvasView?

  init(_ view: ChartCanvasView) { self.view = view }

  @objc func step(_ link: CADisplayLink) {
    guard let view else {
      link.invalidate()
      return
    }
    view.step()
  }
}
