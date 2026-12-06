internal import UIKit

/// A layer as drawn in one frame: its scene description, its numbers at this point of the
/// animation, and its opacity (fading in or out).
struct ChartDrawnLayer {
  let layer: ChartLayer
  let values: [Double]
  let opacity: CGFloat
}

/// Draws a scene with Core Graphics. Stateless: everything comes from the arguments.
enum ChartPainter {
  static func draw(
    in context: CGContext, layout: ChartLayout, scene: ChartSceneModel, geometry: [Double], layers: [ChartDrawnLayer]
  ) {
    let plot = layout.plotRect
    if let background = scene.plotBackground {
      context.setFillColor(ChartStyle.cgColor(background))
      context.fill(plot)
    }
    drawGrid(in: context, layout: layout)
    for drawn in layers where drawn.opacity > 0.001 {
      context.saveGState()
      let opacity = drawn.opacity * CGFloat(drawn.layer.opacity ?? 1)
      if opacity < 0.999 {
        context.setAlpha(opacity)
        context.beginTransparencyLayer(auxiliaryInfo: nil)
      }
      // Zoomed in, everything in plot space scrolls under the plot's edges.
      if drawn.layer.clip || (layout.isZoomed && drawn.layer.space == "plot") {
        let outset = CGFloat(drawn.layer.stroke?.width ?? 0) / 2 + 1
        context.clip(to: plot.insetBy(dx: -outset, dy: -outset))
      }
      draw(drawn, in: context, layout: layout, geometry: geometry)
      if opacity < 0.999 { context.endTransparencyLayer() }
      context.restoreGState()
    }
    drawAxes(in: context, layout: layout)
  }

  // MARK: Axes

  private static func drawGrid(in context: CGContext, layout: ChartLayout) {
    let plot = layout.plotRect
    for axis in layout.axes {
      guard let grid = axis.axis.grid else { continue }
      context.saveGState()
      ChartStyle.apply(grid, to: context)
      let half = CGFloat(grid.width) / 2
      for p in axis.tickPositions {
        if axis.axis.isVertical {
          guard p >= plot.minY - half - 0.5, p <= plot.maxY + half + 0.5 else { continue }
          let y = snap(p, width: grid.width)
          context.move(to: CGPoint(x: plot.minX, y: y))
          context.addLine(to: CGPoint(x: plot.maxX, y: y))
        } else {
          guard p >= plot.minX - half - 0.5, p <= plot.maxX + half + 0.5 else { continue }
          let x = snap(p, width: grid.width)
          context.move(to: CGPoint(x: x, y: plot.minY))
          context.addLine(to: CGPoint(x: x, y: plot.maxY))
        }
      }
      context.strokePath()
      context.restoreGState()
    }
  }

  private static func drawAxes(in context: CGContext, layout: ChartLayout) {
    let plot = layout.plotRect
    for axis in layout.axes {
      context.saveGState()
      if let line = axis.axis.line {
        ChartStyle.apply(line, to: context)
        switch axis.axis.position {
        case "left":
          context.move(to: CGPoint(x: snap(plot.minX, width: line.width), y: plot.minY))
          context.addLine(to: CGPoint(x: snap(plot.minX, width: line.width), y: plot.maxY))
        case "right":
          context.move(to: CGPoint(x: snap(plot.maxX, width: line.width), y: plot.minY))
          context.addLine(to: CGPoint(x: snap(plot.maxX, width: line.width), y: plot.maxY))
        case "top":
          context.move(to: CGPoint(x: plot.minX, y: snap(plot.minY, width: line.width)))
          context.addLine(to: CGPoint(x: plot.maxX, y: snap(plot.minY, width: line.width)))
        default:
          context.move(to: CGPoint(x: plot.minX, y: snap(plot.maxY, width: line.width)))
          context.addLine(to: CGPoint(x: plot.maxX, y: snap(plot.maxY, width: line.width)))
        }
        context.strokePath()
      }
      if let length = axis.axis.tickLength, length > 0 {
        let stroke = axis.axis.tickStroke ?? axis.axis.line ?? ChartStroke(color: axis.axis.font.color, gradient: nil, width: 1, dash: nil, cap: nil, join: nil)
        ChartStyle.apply(stroke, to: context)
        context.setLineDash(phase: 0, lengths: [])
        let l = CGFloat(length)
        for p in axis.tickPositions {
          switch axis.axis.position {
          case "left":
            context.move(to: CGPoint(x: plot.minX - l, y: p))
            context.addLine(to: CGPoint(x: plot.minX, y: p))
          case "right":
            context.move(to: CGPoint(x: plot.maxX, y: p))
            context.addLine(to: CGPoint(x: plot.maxX + l, y: p))
          case "top":
            context.move(to: CGPoint(x: p, y: plot.minY - l))
            context.addLine(to: CGPoint(x: p, y: plot.minY))
          default:
            context.move(to: CGPoint(x: p, y: plot.maxY))
            context.addLine(to: CGPoint(x: p, y: plot.maxY + l))
          }
        }
        context.strokePath()
      }
      context.restoreGState()
      UIGraphicsPushContext(context)
      for label in axis.labels { label.text.draw(at: label.frame.origin) }
      if let title = axis.title {
        if axis.axis.isVertical {
          context.saveGState()
          context.translateBy(x: title.frame.midX, y: title.frame.midY)
          context.rotate(by: axis.axis.position == "left" ? -.pi / 2 : .pi / 2)
          let size = title.text.size()
          title.text.draw(at: CGPoint(x: -size.width / 2, y: -size.height / 2))
          context.restoreGState()
        } else {
          title.text.draw(at: title.frame.origin)
        }
      }
      UIGraphicsPopContext()
    }
  }

  /// Puts a hairline on the pixel grid so it stays crisp.
  private static func snap(_ value: CGFloat, width: Double) -> CGFloat {
    let scale = UIScreen.main.scale
    let pixels = (CGFloat(width) * scale).rounded()
    let offset: CGFloat = chartInt(pixels, fallback: 0) % 2 == 1 ? 0.5 / scale : 0
    return (value * scale).rounded() / scale + offset
  }

  // MARK: Layers

  private static func draw(_ drawn: ChartDrawnLayer, in context: CGContext, layout: ChartLayout, geometry: [Double]) {
    let layer = drawn.layer
    let rect = layout.rect(for: layer.space)
    switch layer.kind {
    case "path":
      // A line only: segments left or right of the plot are dropped (zoomed series run on).
      let cull: ClosedRange<CGFloat>? =
        // Dashed lines keep every segment: dropping some would shift the dash pattern while scrolling.
        layer.fill == nil && (layer.stroke?.dash ?? []).isEmpty && layout.isZoomed && layout.window.axis != "y" && rect == layout.plotRect
        ? (layout.plotRect.minX - CGFloat(layer.stroke?.width ?? 0) - 1)...(layout.plotRect.maxX + CGFloat(layer.stroke?.width ?? 0) + 1) : nil
      let path = makePath(drawn.values, layout: layout, rect: rect, cullX: cull)
      if let fill = layer.fill { fillPath(path, fill: fill, in: context, layout: layout, rect: rect) }
      if let stroke = layer.stroke { strokePath(path, stroke: stroke, in: context, layout: layout, rect: rect) }
    case "rects":
      drawRects(drawn.values, layer: layer, in: context, layout: layout, rect: rect, geometry: geometry)
    case "points":
      drawPoints(drawn.values, layer: layer, in: context, layout: layout, rect: rect, geometry: geometry)
    case "segments":
      drawSegments(drawn.values, layer: layer, in: context, layout: layout, rect: rect, geometry: geometry)
    case "labels":
      drawLabels(layer, in: context, layout: layout, rect: rect)
    default:
      break
    }
  }

  static func makePath(_ values: [Double], layout: ChartLayout, rect: CGRect, cullX: ClosedRange<CGFloat>? = nil) -> CGMutablePath {
    let path = CGMutablePath()
    var i = 0
    let n = values.count
    func p(_ k: Int) -> CGPoint { layout.point(values[k], values[k + 1], in: rect) }
    if let cull = cullX { return culledPath(values, cull: cull, point: p) }
    while i < n {
      switch chartInt(values[i]) {
      case 0:
        guard i + 2 < n else { return path }
        path.move(to: p(i + 1))
        i += 3
      case 1:
        guard i + 2 < n else { return path }
        if path.isEmpty { path.move(to: p(i + 1)) } else { path.addLine(to: p(i + 1)) }
        i += 3
      case 2:
        guard i + 6 < n else { return path }
        if path.isEmpty { path.move(to: p(i + 5)) } else { path.addCurve(to: p(i + 5), control1: p(i + 1), control2: p(i + 3)) }
        i += 7
      case 3:
        if !path.isEmpty { path.closeSubpath() }
        i += 1
      default:
        return path
      }
    }
    return path
  }

  /// An open path (move, line and curve commands) without the segments entirely left or right of
  /// `cull`. The pen moves lazily, so a run of dropped segments costs nothing to stroke.
  private static func culledPath(_ values: [Double], cull: ClosedRange<CGFloat>, point p: (Int) -> CGPoint) -> CGMutablePath {
    let path = CGMutablePath()
    let n = values.count
    var i = 0
    var pen: CGPoint?
    var moved = false
    func outside(_ xs: CGFloat...) -> Bool { xs.allSatisfy { $0 < cull.lowerBound } || xs.allSatisfy { $0 > cull.upperBound } }
    while i < n {
      switch chartInt(values[i]) {
      case 0:
        guard i + 2 < n else { return path }
        pen = p(i + 1)
        moved = false
        i += 3
      case 1:
        guard i + 2 < n else { return path }
        let q = p(i + 1)
        if let from = pen, !outside(from.x, q.x) {
          if !moved { path.move(to: from); moved = true }
          path.addLine(to: q)
        } else {
          moved = false
        }
        pen = q
        i += 3
      case 2:
        guard i + 6 < n else { return path }
        let c1 = p(i + 1)
        let c2 = p(i + 3)
        let q = p(i + 5)
        if let from = pen, !outside(from.x, c1.x, c2.x, q.x) {
          if !moved { path.move(to: from); moved = true }
          path.addCurve(to: q, control1: c1, control2: c2)
        } else {
          moved = false
        }
        pen = q
        i += 7
      case 3:
        if moved { path.closeSubpath() }
        i += 1
      default:
        return path
      }
    }
    return path
  }

  private static func gradientPoints(_ gradient: ChartGradient, layout: ChartLayout, rect: CGRect) -> (CGPoint, CGPoint) {
    let from = layout.point(gradient.from.first ?? 0, gradient.from.dropFirst().first ?? 0, in: rect)
    let to = layout.point(gradient.to.first ?? 0, gradient.to.dropFirst().first ?? 0, in: rect)
    return (from, to)
  }

  private static func fillPath(_ path: CGPath, fill: ChartFill, in context: CGContext, layout: ChartLayout, rect: CGRect) {
    switch fill {
    case .solid(let color):
      context.addPath(path)
      context.setFillColor(ChartStyle.cgColor(color))
      context.fillPath()
    case .linear(let gradient):
      guard let cgGradient = ChartStyle.gradient(gradient) else { return }
      context.saveGState()
      context.addPath(path)
      context.clip()
      let (from, to) = gradientPoints(gradient, layout: layout, rect: rect)
      context.drawLinearGradient(cgGradient, start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
      context.restoreGState()
    }
  }

  private static func strokePath(_ path: CGPath, stroke: ChartStroke, in context: CGContext, layout: ChartLayout, rect: CGRect) {
    context.saveGState()
    ChartStyle.apply(stroke, to: context)
    context.addPath(path)
    if let gradient = stroke.gradient, let cgGradient = ChartStyle.gradient(gradient) {
      context.replacePathWithStrokedPath()
      context.clip()
      let (from, to) = gradientPoints(gradient, layout: layout, rect: rect)
      context.drawLinearGradient(cgGradient, start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    } else {
      context.strokePath()
    }
    context.restoreGState()
  }

  private static func colorAt(_ range: ChartRange?, _ index: Int, geometry: [Double]) -> ChartColor? {
    guard let range, index < range.length else { return nil }
    let k = range.offset + index
    guard k < geometry.count else { return nil }
    return ChartColor(number: geometry[k])
  }

  /// The view rectangle of bar `i` and whether its value grows in the positive direction.
  static func barRect(_ values: [Double], _ i: Int, layer: ChartLayer, layout: ChartLayout, rect: CGRect) -> (CGRect, Bool)? {
    let k = i * 4
    guard k + 3 < values.count else { return nil }
    let position = values[k]
    let thickness = values[k + 1]
    let base = values[k + 2]
    let end = values[k + 3]
    guard position.isFinite, thickness.isFinite, base.isFinite, end.isFinite else { return nil }
    let horizontal = layer.horizontal == true
    let a = horizontal ? layout.point(base, position, in: rect) : layout.point(position, base, in: rect)
    let b = horizontal ? layout.point(end, position + thickness, in: rect) : layout.point(position + thickness, end, in: rect)
    var frame = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
    if let minLength = layer.minLength {
      let m = CGFloat(minLength)
      if horizontal, frame.width < m {
        frame = frame.insetBy(dx: (frame.width - m) / 2, dy: 0)
      } else if !horizontal, frame.height < m {
        frame = frame.insetBy(dx: 0, dy: (frame.height - m) / 2)
      }
    }
    return (frame, end >= base)
  }

  private static func barPath(_ frame: CGRect, positive: Bool, layer: ChartLayer, rtl: Bool) -> CGPath {
    let horizontal = layer.horizontal == true
    let along = horizontal ? frame.width : frame.height
    let across = horizontal ? frame.height : frame.width
    let roundBase = layer.radiusBase == true
    let radius = min(CGFloat(layer.radius ?? 0), across / 2, roundBase ? along / 2 : along)
    guard radius > 0.25 else { return CGPath(rect: frame, transform: nil) }
    var corners: UIRectCorner
    if horizontal {
      let right = positive != rtl
      corners = right ? [.topRight, .bottomRight] : [.topLeft, .bottomLeft]
    } else {
      corners = positive ? [.topLeft, .topRight] : [.bottomLeft, .bottomRight]
    }
    if roundBase { corners = .allCorners }
    return UIBezierPath(roundedRect: frame, byRoundingCorners: corners, cornerRadii: CGSize(width: radius, height: radius)).cgPath
  }

  private static func drawRects(_ values: [Double], layer: ChartLayer, in context: CGContext, layout: ChartLayout, rect: CGRect, geometry: [Double]) {
    let count = values.count / 4
    let combined = CGMutablePath()
    for i in 0..<count {
      guard let (frame, positive) = barRect(values, i, layer: layer, layout: layout, rect: rect) else { continue }
      let isEmpty = layer.horizontal == true ? frame.width < 0.01 : frame.height < 0.01
      if isEmpty { continue }
      let path = barPath(frame, positive: positive, layer: layer, rtl: layout.rtl)
      if let color = colorAt(layer.colors, i, geometry: geometry) {
        guard color.alpha > 0 else { continue }
        context.addPath(path)
        context.setFillColor(ChartStyle.cgColor(color))
        context.fillPath()
      } else {
        combined.addPath(path)
      }
    }
    if !combined.isEmpty, let fill = layer.fill { fillPath(combined, fill: fill, in: context, layout: layout, rect: rect) }
    if let stroke = layer.stroke {
      context.saveGState()
      ChartStyle.apply(stroke, to: context)
      for i in 0..<count {
        guard let (frame, positive) = barRect(values, i, layer: layer, layout: layout, rect: rect) else { continue }
        context.addPath(barPath(frame, positive: positive, layer: layer, rtl: layout.rtl))
      }
      context.strokePath()
      context.restoreGState()
    }
  }

  static func shapePath(_ shape: String?, center: CGPoint, radius r: CGFloat) -> CGPath {
    switch shape {
    case "square":
      return CGPath(rect: CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2), transform: nil)
    case "diamond":
      let path = CGMutablePath()
      path.move(to: CGPoint(x: center.x, y: center.y - r * 1.2))
      path.addLine(to: CGPoint(x: center.x + r * 1.2, y: center.y))
      path.addLine(to: CGPoint(x: center.x, y: center.y + r * 1.2))
      path.addLine(to: CGPoint(x: center.x - r * 1.2, y: center.y))
      path.closeSubpath()
      return path
    case "triangle":
      let path = CGMutablePath()
      path.move(to: CGPoint(x: center.x, y: center.y - r * 1.25))
      path.addLine(to: CGPoint(x: center.x + r * 1.1, y: center.y + r * 0.75))
      path.addLine(to: CGPoint(x: center.x - r * 1.1, y: center.y + r * 0.75))
      path.closeSubpath()
      return path
    default:
      return CGPath(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2), transform: nil)
    }
  }

  private static func drawPoints(_ values: [Double], layer: ChartLayer, in context: CGContext, layout: ChartLayout, rect: CGRect, geometry: [Double]) {
    let count = values.count / 2
    let defaultColor = layer.color ?? ChartColor(0x000000ff)
    let sizes = layer.sizes.map { Array($0.values(in: geometry)) }
    for i in 0..<count {
      let x = values[i * 2]
      let y = values[i * 2 + 1]
      guard x.isFinite, y.isFinite else { continue }
      let center = layout.point(x, y, in: rect)
      let r = CGFloat(sizes.flatMap { i < $0.count ? $0[i] : nil } ?? layer.radius ?? 3)
      let path = shapePath(layer.shape, center: center, radius: r)
      context.addPath(path)
      context.setFillColor(ChartStyle.cgColor(colorAt(layer.colors, i, geometry: geometry) ?? defaultColor))
      if let stroke = layer.stroke {
        ChartStyle.apply(stroke, to: context)
        context.drawPath(using: .fillStroke)
      } else {
        context.fillPath()
      }
    }
  }

  private static func drawSegments(_ values: [Double], layer: ChartLayer, in context: CGContext, layout: ChartLayout, rect: CGRect, geometry: [Double]) {
    guard let stroke = layer.stroke else { return }
    context.saveGState()
    ChartStyle.apply(stroke, to: context)
    let count = values.count / 4
    for i in 0..<count {
      let k = i * 4
      guard values[k].isFinite, values[k + 1].isFinite, values[k + 2].isFinite, values[k + 3].isFinite else { continue }
      // Segments past the end of `colors` use the stroke's own color, not the previous segment's.
      let color = colorAt(layer.colors, i, geometry: geometry) ?? stroke.color
      guard color.alpha > 0 else { continue }
      context.setStrokeColor(ChartStyle.cgColor(color))
      context.move(to: layout.point(values[k], values[k + 1], in: rect))
      context.addLine(to: layout.point(values[k + 2], values[k + 3], in: rect))
      context.strokePath()
    }
    context.restoreGState()
  }

  private static func drawLabels(_ layer: ChartLayer, in context: CGContext, layout: ChartLayout, rect: CGRect) {
    guard let items = layer.items else { return }
    UIGraphicsPushContext(context)
    defer { UIGraphicsPopContext() }
    for item in items {
      let text = NSAttributedString(string: item.text, attributes: ChartStyle.attributes(item.font, scale: layout.fontScale))
      let size = ChartStyle.size(of: text, font: item.font, scale: layout.fontScale)
      let padding = CGFloat(item.padding ?? (item.background == nil ? 0 : 4))
      let box = CGSize(width: size.width + padding * 2, height: size.height + padding * 2)
      let anchor = layout.point(item.x, item.y, in: rect)
      let dx = CGFloat(item.dx ?? 0) * (layout.rtl ? -1 : 1)
      var origin = CGPoint(x: anchor.x + dx, y: anchor.y + CGFloat(item.dy ?? 0))
      var align = item.align ?? "center"
      if layout.rtl { align = align == "start" ? "end" : align == "end" ? "start" : align }
      switch align {
      case "start": break
      case "end": origin.x -= box.width
      default: origin.x -= box.width / 2
      }
      switch item.baseline ?? "middle" {
      case "top": break
      case "bottom": origin.y -= box.height
      default: origin.y -= box.height / 2
      }
      var frame = CGRect(origin: origin, size: box)
      if layer.keepInside == true {
        let b = layout.bounds
        if frame.minX < b.minX { frame.origin.x = b.minX }
        if frame.maxX > b.maxX { frame.origin.x = b.maxX - frame.width }
        if frame.minY < b.minY { frame.origin.y = b.minY }
        if frame.maxY > b.maxY { frame.origin.y = b.maxY - frame.height }
      }
      if let background = item.background {
        context.setFillColor(ChartStyle.cgColor(background))
        context.addPath(UIBezierPath(roundedRect: frame, cornerRadius: CGFloat(item.radius ?? 4)).cgPath)
        context.fillPath()
      }
      text.draw(at: CGPoint(x: frame.minX + padding, y: frame.minY + padding))
    }
  }
}
