internal import UIKit

/// Draws the selection above the chart: band, crosshair, markers, the selected slice and the
/// callout. It redraws on its own while the user scrubs, so the chart below is not redrawn.
final class ChartOverlayView: UIView {
  var layout: ChartLayout?
  var scene: ChartSceneModel = .empty
  var geometry: [Double] = []
  var slot = -1
  /// The two ends of a two-finger range selection, as slots.
  var range: (Int, Int)?
  var callout: ChartCalloutContent?
  /// Fill color of each pie slice, by slot.
  var sliceColors: [ChartColor] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    contentMode = .redraw
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  private var interaction: ChartInteraction { scene.interaction }

  /// The selected position along the snapping axis, normalized.
  func position(of slot: Int) -> Double? {
    guard let range = interaction.positions, slot >= 0, slot < range.length, range.offset + slot < geometry.count else { return nil }
    return geometry[range.offset + slot]
  }

  /// Marker points of a slot in view coordinates.
  func markerPoints(of slot: Int) -> [(CGPoint, ChartMarker)] {
    guard let layout, let p = position(of: slot) else { return [] }
    var points: [(CGPoint, ChartMarker)] = []
    for marker in interaction.markers {
      guard slot < marker.values.length, marker.values.offset + slot < geometry.count else { continue }
      let v = geometry[marker.values.offset + slot]
      guard v.isFinite, v >= -0.001, v <= 1.001 else { continue }
      let point = interaction.mode == "y" ? layout.point(v, p, in: layout.plotRect) : layout.point(p, v, in: layout.plotRect)
      points.append((point, marker))
    }
    return points
  }

  /// The point the selection reports to JavaScript: the highest marker, or the top of the plot.
  func anchor(of slot: Int) -> CGPoint {
    guard let layout else { return .zero }
    if interaction.mode == "sector", let (start, end) = sectorAngles(slot) {
      let mid = (start + end) / 2
      let square = layout.squareRect
      let r = square.width / 2 * CGFloat((interaction.sector?.outer ?? 1) + (interaction.sector?.inner ?? 0)) / 2
      return CGPoint(x: square.midX + r * CGFloat(sin(mid)), y: square.midY - r * CGFloat(cos(mid)))
    }
    guard let p = position(of: slot) else { return .zero }
    let markers = markerPoints(of: slot)
    if interaction.mode == "y" {
      let y = layout.viewY(p)
      return CGPoint(x: markers.map(\.0.x).max() ?? layout.plotRect.maxX, y: y)
    }
    let x = layout.viewX(p)
    return CGPoint(x: x, y: markers.map(\.0.y).min() ?? layout.plotRect.minY)
  }

  /// Where a range selection's callout points: the middle of the range, at the top of the plot.
  func rangeAnchor() -> CGPoint {
    guard let layout, let (a, b) = range, let pa = position(of: a), let pb = position(of: b) else { return .zero }
    if interaction.mode == "y" {
      return CGPoint(x: layout.plotRect.maxX, y: (layout.viewY(pa) + layout.viewY(pb)) / 2)
    }
    return CGPoint(x: (layout.viewX(pa) + layout.viewX(pb)) / 2, y: layout.plotRect.minY)
  }

  func sectorAngles(_ slot: Int) -> (Double, Double)? {
    guard let sector = interaction.sector, slot >= 0, slot * 2 + 1 < sector.angles.length else { return nil }
    let k = sector.angles.offset + slot * 2
    guard k + 1 < geometry.count else { return nil }
    return (geometry[k], geometry[k + 1])
  }

  override func draw(_ rect: CGRect) {
    guard let layout, let context = UIGraphicsGetCurrentContext() else { return }
    let plot = layout.plotRect
    if let (a, b) = range, let pa = position(of: a), let pb = position(of: b) {
      context.saveGState()
      context.clip(to: plot.insetBy(dx: -1, dy: -1))
      if let fill = interaction.rangeFill {
        context.setFillColor(ChartStyle.cgColor(fill))
        if interaction.mode == "y" {
          let y0 = layout.viewY(pa)
          let y1 = layout.viewY(pb)
          context.fill(CGRect(x: plot.minX, y: min(y0, y1), width: plot.width, height: abs(y1 - y0)))
        } else {
          let x0 = layout.viewX(pa)
          let x1 = layout.viewX(pb)
          context.fill(CGRect(x: min(x0, x1), y: plot.minY, width: abs(x1 - x0), height: plot.height))
        }
      }
      for end in [a, b] { drawSelection(of: end, in: context, layout: layout, band: false) }
      context.restoreGState()
      if let callout, let style = interaction.callout { drawCallout(callout, style: style, anchor: rangeAnchor(), markers: [], in: context, layout: layout) }
      return
    }
    guard slot >= 0 else { return }
    if interaction.mode == "sector" {
      drawSlice(in: context, layout: layout)
    } else {
      context.saveGState()
      // Zoomed in, a selection scrolled out of view is not drawn.
      if layout.isZoomed { context.clip(to: plot.insetBy(dx: -12, dy: -12)) }
      drawSelection(of: slot, in: context, layout: layout, band: true)
      context.restoreGState()
    }
    if let callout, let style = interaction.callout {
      drawCallout(callout, style: style, anchor: anchor(of: slot), markers: markerPoints(of: slot).map(\.0), in: context, layout: layout)
    }
  }

  /// Band, crosshair and markers of one slot.
  private func drawSelection(of slot: Int, in context: CGContext, layout: ChartLayout, band drawBand: Bool) {
    let plot = layout.plotRect
    if let p = position(of: slot) {
      let markers = markerPoints(of: slot)
      if drawBand, let band = interaction.band {
        context.setFillColor(ChartStyle.cgColor(band.color))
        let thickness = CGFloat(band.thickness)
        if interaction.mode == "y" {
          let h = thickness * plot.height / CGFloat(layout.window.span)
          context.fill(CGRect(x: plot.minX, y: layout.viewY(p) - h / 2, width: plot.width, height: h))
        } else {
          let w = thickness * plot.width / CGFloat(layout.window.span)
          context.fill(CGRect(x: layout.viewX(p) - w / 2, y: plot.minY, width: w, height: plot.height))
        }
      }
      if let stroke = interaction.crosshair?.x, interaction.mode != "y" {
        context.saveGState()
        ChartStyle.apply(stroke, to: context)
        let x = layout.viewX(p)
        context.move(to: CGPoint(x: x, y: plot.minY))
        context.addLine(to: CGPoint(x: x, y: plot.maxY))
        context.strokePath()
        context.restoreGState()
      }
      if let stroke = interaction.crosshair?.y, interaction.mode == "y" || interaction.mode == "xy",
        let y = interaction.mode == "xy" ? markers.first?.0.y : layout.viewY(p)
      {
        context.saveGState()
        ChartStyle.apply(stroke, to: context)
        context.move(to: CGPoint(x: plot.minX, y: y))
        context.addLine(to: CGPoint(x: plot.maxX, y: y))
        context.strokePath()
        context.restoreGState()
      }
      for (point, marker) in markers {
        let ring = CGFloat(marker.radius + marker.ringWidth)
        context.setFillColor(ChartStyle.cgColor(marker.ringColor))
        context.fillEllipse(in: CGRect(x: point.x - ring, y: point.y - ring, width: ring * 2, height: ring * 2))
        let r = CGFloat(marker.radius)
        context.setFillColor(ChartStyle.cgColor(marker.color))
        context.fillEllipse(in: CGRect(x: point.x - r, y: point.y - r, width: r * 2, height: r * 2))
      }
    }
  }

  private func drawSlice(in context: CGContext, layout: ChartLayout) {
    guard let (start, end) = sectorAngles(slot), let sector = interaction.sector, slot < sliceColors.count else { return }
    let square = layout.squareRect
    let center = CGPoint(x: square.midX, y: square.midY)
    let outer = square.width / 2 * CGFloat(sector.outer) + 6
    let inner = square.width / 2 * CGFloat(sector.inner)
    // Angles run clockwise from 12 o'clock; UIKit angles run clockwise from 3 o'clock.
    let a0 = CGFloat(start) - .pi / 2
    let a1 = CGFloat(end) - .pi / 2
    let path = CGMutablePath()
    path.addArc(center: center, radius: outer, startAngle: a0, endAngle: a1, clockwise: false)
    if inner > 0 {
      path.addArc(center: center, radius: inner, startAngle: a1, endAngle: a0, clockwise: true)
    } else {
      path.addLine(to: center)
    }
    path.closeSubpath()
    context.addPath(path)
    context.setFillColor(ChartStyle.cgColor(sliceColors[slot]))
    context.fillPath()
  }

  private func drawCallout(
    _ content: ChartCalloutContent, style: ChartCalloutStyle, anchor: CGPoint, markers points: [CGPoint], in context: CGContext, layout: ChartLayout
  ) {
    let size = CGFloat(style.fontSize) * layout.fontScale
    let titleFont = UIFont.systemFont(ofSize: CGFloat(style.fontSize - 1) * layout.fontScale, weight: .medium)
    let nameFont = UIFont.systemFont(ofSize: size, weight: .regular)
    let valueFont = UIFont.monospacedDigitSystemFont(ofSize: size, weight: .semibold)
    let title = NSAttributedString(string: content.title, attributes: [.font: titleFont, .foregroundColor: ChartStyle.color(style.titleColor)])
    let multiple = content.rows.count > 1
    let rows = content.rows.map { row -> (NSAttributedString, NSAttributedString, ChartColor) in
      (
        NSAttributedString(string: multiple ? row.name : "", attributes: [.font: nameFont, .foregroundColor: ChartStyle.color(style.secondaryColor)]),
        NSAttributedString(string: row.value, attributes: [.font: valueFont, .foregroundColor: ChartStyle.color(style.textColor)]),
        row.color
      )
    }
    let padding: CGFloat = 8
    let dot: CGFloat = multiple ? 8 : 0
    let dotGap: CGFloat = multiple ? 6 : 0
    let columnGap: CGFloat = multiple ? 12 : 0
    let rowGap: CGFloat = 3
    let nameWidth = rows.map { ceil($0.0.size().width) }.max() ?? 0
    let valueWidth = rows.map { ceil($0.1.size().width) }.max() ?? 0
    let rowHeight = ceil(max(nameFont.lineHeight, valueFont.lineHeight))
    let titleSize = title.size()
    let width = max(ceil(titleSize.width), dot + dotGap + nameWidth + columnGap + valueWidth) + padding * 2
    let height = padding * 2 + (content.title.isEmpty ? 0 : ceil(titleSize.height) + (rows.isEmpty ? 0 : 4)) + CGFloat(rows.count) * rowHeight + CGFloat(max(0, rows.count - 1)) * rowGap
    let bounds = layout.bounds.insetBy(dx: 2, dy: 2)
    var frame = CGRect(x: anchor.x - width / 2, y: 0, width: width, height: height)
    if (style.placement == "point" || interaction.mode == "y") && range == nil {
      frame.origin.y = anchor.y - height - 12
      if frame.minY < bounds.minY { frame.origin.y = anchor.y + 12 }
    } else {
      frame.origin.y = bounds.minY
      // Step aside when the callout would cover a selected point.
      if points.contains(where: { frame.insetBy(dx: -6, dy: -6).contains($0) }) {
        let right = CGRect(x: anchor.x + 12, y: frame.minY, width: width, height: height)
        frame = right.maxX <= bounds.maxX ? right : CGRect(x: anchor.x - 12 - width, y: frame.minY, width: width, height: height)
      }
    }
    frame.origin.x = min(max(frame.minX, bounds.minX), bounds.maxX - width)
    frame.origin.y = min(max(frame.minY, bounds.minY), bounds.maxY - height)
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: 2), blur: 8, color: UIColor.black.withAlphaComponent(0.18).cgColor)
    context.setFillColor(ChartStyle.cgColor(style.background))
    context.addPath(UIBezierPath(roundedRect: frame, cornerRadius: CGFloat(style.radius)).cgPath)
    context.fillPath()
    context.restoreGState()
    UIGraphicsPushContext(context)
    var y = frame.minY + padding
    if !content.title.isEmpty {
      title.draw(at: CGPoint(x: frame.minX + padding, y: y))
      y += ceil(titleSize.height) + (rows.isEmpty ? 0 : 4)
    }
    for (name, value, color) in rows {
      var x = frame.minX + padding
      if multiple {
        context.setFillColor(ChartStyle.cgColor(color))
        context.addPath(UIBezierPath(roundedRect: CGRect(x: x, y: y + (rowHeight - dot) / 2, width: dot, height: dot), cornerRadius: 2).cgPath)
        context.fillPath()
        x += dot + dotGap
        name.draw(at: CGPoint(x: x, y: y + (rowHeight - name.size().height) / 2))
      }
      let valueSize = value.size()
      value.draw(at: CGPoint(x: frame.maxX - padding - valueSize.width, y: y + (rowHeight - valueSize.height) / 2))
      y += rowHeight + rowGap
    }
    UIGraphicsPopContext()
  }
}
