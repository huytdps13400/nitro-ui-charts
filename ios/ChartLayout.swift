internal import UIKit

/// A placed axis label.
struct ChartPlacedLabel {
  let text: NSAttributedString
  let frame: CGRect
}

/// Where an axis draws its grid, ticks and labels, in view coordinates.
struct ChartAxisLayout {
  let axis: ChartAxis
  /// View coordinate of each tick along the axis direction (x for top/bottom, y for left/right).
  let tickPositions: [CGFloat]
  let labels: [ChartPlacedLabel]
  let title: ChartPlacedLabel?
}

/// The plot rectangle and axis layout for a scene in a view of a given size. Computed once per
/// scene and size, not per animation frame.
struct ChartLayout {
  let bounds: CGRect
  let plotRect: CGRect
  let axes: [ChartAxisLayout]
  let rtl: Bool
  /// The visible window of the plot along `window.axis` ("x" or "y"); (0, 1) shows everything.
  var window = ChartWindow.full
  /// Multiplier for every text size in the scene (Dynamic Type), 1 when scaling is off.
  var fontScale: CGFloat = 1

  /// Whether part of the plot is scrolled out of view.
  var isZoomed: Bool { window.span < 0.9999 }

  /// A square centered in the plot, for pies.
  var squareRect: CGRect {
    let side = min(plotRect.width, plotRect.height)
    return CGRect(x: plotRect.midX - side / 2, y: plotRect.midY - side / 2, width: side, height: side)
  }

  func rect(for space: String) -> CGRect { space == "square" ? squareRect : plotRect }

  func point(_ x: Double, _ y: Double, in rect: CGRect) -> CGPoint {
    var x = x
    var y = y
    // Plot-space geometry is in full-domain coordinates; the window maps onto the plot.
    if isZoomed, rect == plotRect {
      if window.axis == "y" { y = (y - window.start) / window.span } else { x = (x - window.start) / window.span }
    }
    let nx = rtl ? 1 - x : x
    return CGPoint(x: rect.minX + CGFloat(nx) * rect.width, y: rect.maxY - CGFloat(y) * rect.height)
  }

  func viewX(_ x: Double) -> CGFloat { point(x, 0, in: plotRect).x }
  func viewY(_ y: Double) -> CGFloat { point(0, y, in: plotRect).y }

  /// Normalized plot x of a view x.
  /// Normalized plot x of a view x, in full-domain coordinates.
  func normalizedX(_ x: CGFloat) -> Double {
    guard plotRect.width > 0 else { return 0 }
    let raw = Double((x - plotRect.minX) / plotRect.width)
    let value = rtl ? 1 - raw : raw
    return isZoomed && window.axis != "y" ? window.start + value * window.span : value
  }

  /// Normalized plot y of a view y, in full-domain coordinates.
  func normalizedY(_ y: CGFloat) -> Double {
    guard plotRect.height > 0 else { return 0 }
    let value = Double((plotRect.maxY - y) / plotRect.height)
    return isZoomed && window.axis == "y" ? window.start + value * window.span : value
  }

  /// Fraction 0...1 of the plot along the window's axis at a view point (not full-domain).
  func windowFraction(at point: CGPoint) -> Double {
    if window.axis == "y" {
      guard plotRect.height > 0 else { return 0 }
      return Double((plotRect.maxY - point.y) / plotRect.height)
    }
    guard plotRect.width > 0 else { return 0 }
    let raw = Double((point.x - plotRect.minX) / plotRect.width)
    return rtl ? 1 - raw : raw
  }

  static func make(scene: ChartSceneModel, geometry: [Double], bounds: CGRect, window: ChartWindow = .full, fontScale: CGFloat = 1) -> ChartLayout {
    place(measure(scene: scene, geometry: geometry, bounds: bounds, fontScale: fontScale), window: window)
  }

  /// Measures every label and sizes the axis gutters: the costly half of a layout, which does not
  /// depend on the visible window. Scrolling and zooming only `place` the measured scene again.
  static func measure(scene: ChartSceneModel, geometry: [Double], bounds: CGRect, fontScale: CGFloat) -> ChartMeasure {
    let insets = scene.insets.map { CGFloat($0) } + [0, 0, 0, 0]
    let content = CGRect(
      x: bounds.minX + insets[3], y: bounds.minY + insets[0],
      width: max(0, bounds.width - insets[1] - insets[3]), height: max(0, bounds.height - insets[0] - insets[2]))

    // Measure every axis's labels to size its gutter.
    let measured: [ChartMeasure.Axis] = scene.axes.map { axis in
      let ticks = Array(axis.ticks.values(in: geometry))
      let attributes = ChartStyle.attributes(axis.font, scale: fontScale)
      let texts = axis.labels.map { NSAttributedString(string: $0, attributes: attributes) }
      let sizes = texts.map { ChartStyle.size(of: $0, font: axis.font, scale: fontScale) }
      let title = axis.title.map { NSAttributedString(string: $0.text, attributes: ChartStyle.attributes($0.font, scale: fontScale)) }
      return ChartMeasure.Axis(axis: axis, ticks: ticks, texts: texts, sizes: sizes, title: title)
    }
    var gutters: [String: CGFloat] = ["left": 0, "right": 0, "top": 0, "bottom": 0]
    for m in measured where m.axis.inside != true {
      let labelExtent: CGFloat =
        m.axis.isVertical
        ? (m.sizes.map(\.width).max() ?? 0)
        : (m.sizes.map(\.height).max() ?? ChartStyle.font(m.axis.font, scale: fontScale).lineHeight)
      let titleExtent = m.title.map { ceil($0.size().height) + 4 } ?? 0
      let hasLabels = m.texts.contains { $0.length > 0 }
      let size =
        m.axis.size.map { CGFloat($0) }
        ?? ((hasLabels ? labelExtent + CGFloat(m.axis.labelGap) : 0) + CGFloat(m.axis.tickLength ?? 0) + titleExtent)
      gutters[m.axis.position] = max(gutters[m.axis.position] ?? 0, size)
    }
    // Labels of a vertical axis are centered on their ticks: leave room for half a label at the
    // ends when the insets do not.
    let halfLabel = measured.filter { $0.axis.isVertical && $0.axis.inside != true }.flatMap(\.sizes).map(\.height).max().map { $0 / 2 } ?? 0
    let topRoom = max(gutters["top"] ?? 0, max(0, halfLabel - insets[0]))
    let bottomRoom = max(gutters["bottom"] ?? 0, max(0, halfLabel - insets[2]))
    var plot = CGRect(
      x: content.minX + (gutters["left"] ?? 0),
      y: content.minY + topRoom,
      width: content.width - (gutters["left"] ?? 0) - (gutters["right"] ?? 0),
      height: content.height - topRoom - bottomRoom)
    if plot.width < 0 { plot.size.width = 0 }
    if plot.height < 0 { plot.size.height = 0 }
    plot = plot.integral
    return ChartMeasure(bounds: bounds, content: content, plotRect: plot, rtl: scene.rtl, fontScale: fontScale, axes: measured)
  }

  /// Places measured labels and ticks for a visible window.
  static func place(_ measure: ChartMeasure, window: ChartWindow) -> ChartLayout {
    let bounds = measure.bounds
    let content = measure.content
    let plot = measure.plotRect
    let partial = ChartLayout(bounds: bounds, plotRect: plot, axes: [], rtl: measure.rtl, window: window)
    let axes = measure.axes.map { m -> ChartAxisLayout in
      let axis = m.axis
      let positions = m.ticks.map { axis.isVertical ? partial.viewY($0) : partial.viewX($0) }
      // Ticks scrolled out of the plot are not drawn. Labels are thinned over all ticks first, so
      // the kept ones do not change while scrolling.
      var inPlot = [Bool](repeating: true, count: positions.count)
      if partial.isZoomed, axis.isVertical == (window.axis == "y") {
        let lo = (axis.isVertical ? plot.minY : plot.minX) - 0.5
        let hi = (axis.isVertical ? plot.maxY : plot.maxX) + 0.5
        inPlot = positions.map { $0 >= lo && $0 <= hi }
      }
      let gap = CGFloat(axis.labelGap) + CGFloat(axis.tickLength ?? 0)
      var frames: [CGRect] = []
      for (i, size) in m.sizes.enumerated() where i < positions.count {
        let p = positions[i]
        var frame: CGRect
        switch axis.position {
        case "left":
          frame =
            axis.inside == true
            ? CGRect(x: plot.minX + gap, y: p - size.height - 1, width: size.width, height: size.height)
            : CGRect(x: plot.minX - gap - size.width, y: p - size.height / 2, width: size.width, height: size.height)
        case "right":
          frame =
            axis.inside == true
            ? CGRect(x: plot.maxX - gap - size.width, y: p - size.height - 1, width: size.width, height: size.height)
            : CGRect(x: plot.maxX + gap, y: p - size.height / 2, width: size.width, height: size.height)
        case "top":
          frame = CGRect(x: p - size.width / 2, y: plot.minY - gap - size.height, width: size.width, height: size.height)
        default:
          frame =
            axis.inside == true
            ? CGRect(x: p - size.width / 2, y: plot.maxY - gap - size.height, width: size.width, height: size.height)
            : CGRect(x: p - size.width / 2, y: plot.maxY + gap, width: size.width, height: size.height)
        }
        // Keep end labels inside the view instead of cutting them off.
        if !inPlot[i] {
          frames.append(frame)
          continue
        }
        if frame.minX < bounds.minX { frame.origin.x = bounds.minX }
        if frame.maxX > bounds.maxX { frame.origin.x = bounds.maxX - frame.width }
        if frame.minY < bounds.minY { frame.origin.y = bounds.minY }
        if frame.maxY > bounds.maxY { frame.origin.y = bounds.maxY - frame.height }
        frames.append(frame)
      }
      let visible = axis.hideOverlapping ? visibleLabels(frames, texts: m.texts, vertical: axis.isVertical, gap: CGFloat(axis.minLabelGap)) : Array(frames.indices)
      let labels = visible.filter { inPlot[$0] }.map { ChartPlacedLabel(text: m.texts[$0], frame: frames[$0]) }
      var title: ChartPlacedLabel?
      if let text = m.title {
        let size = text.size()
        let frame: CGRect
        switch axis.position {
        case "left": frame = CGRect(x: content.minX, y: plot.midY - size.width / 2, width: size.height, height: size.width)
        case "right": frame = CGRect(x: content.maxX - size.height, y: plot.midY - size.width / 2, width: size.height, height: size.width)
        case "top": frame = CGRect(x: plot.midX - size.width / 2, y: content.minY, width: size.width, height: size.height)
        default: frame = CGRect(x: plot.midX - size.width / 2, y: content.maxY - size.height, width: size.width, height: size.height)
        }
        title = ChartPlacedLabel(text: text, frame: frame)
      }
      return ChartAxisLayout(axis: axis, tickPositions: positions.indices.filter { inPlot[$0] }.map { positions[$0] }, labels: labels, title: title)
    }
    return ChartLayout(bounds: bounds, plotRect: plot, axes: axes, rtl: measure.rtl, window: window, fontScale: measure.fontScale)
  }

  /// Indices of labels to draw: every k-th label for the smallest k at which none overlap, so the
  /// kept labels stay evenly spaced. Empty labels are skipped.
  private static func visibleLabels(_ frames: [CGRect], texts: [NSAttributedString], vertical: Bool, gap: CGFloat) -> [Int] {
    let candidates = frames.indices.filter { texts[$0].length > 0 }
    guard candidates.count > 1 else { return candidates }
    for stride in 1...candidates.count {
      let kept = candidates.enumerated().filter { $0.offset % stride == 0 }.map(\.element)
      var fits = true
      for (a, b) in zip(kept, kept.dropFirst()) {
        let first = frames[a]
        let second = frames[b]
        let separation =
          vertical
          ? max(second.minY - first.maxY, first.minY - second.maxY)
          : max(second.minX - first.maxX, first.minX - second.maxX)
        if separation < gap {
          fits = false
          break
        }
      }
      if fits { return kept }
    }
    return candidates.isEmpty ? [] : [candidates[0]]
  }
}

/// A scene's measured labels and plot rectangle in a view of a given size.
struct ChartMeasure {
  struct Axis {
    let axis: ChartAxis
    let ticks: [Double]
    let texts: [NSAttributedString]
    let sizes: [CGSize]
    let title: NSAttributedString?
  }

  let bounds: CGRect
  let content: CGRect
  let plotRect: CGRect
  let rtl: Bool
  let fontScale: CGFloat
  let axes: [Axis]
}

/// The visible part of the plot along one axis, as normalized full-domain coordinates.
struct ChartWindow: Equatable {
  var axis: String
  var start: Double
  var end: Double

  var span: Double { max(1e-9, end - start) }

  static let full = ChartWindow(axis: "x", start: 0, end: 1)
}
