internal import UIKit

/// Converts scene colors, fonts and strokes to UIKit and Core Graphics values.
enum ChartStyle {
  static func color(_ color: ChartColor) -> UIColor {
    let rgba = color.rgba
    return UIColor(
      red: CGFloat((rgba >> 24) & 0xff) / 255,
      green: CGFloat((rgba >> 16) & 0xff) / 255,
      blue: CGFloat((rgba >> 8) & 0xff) / 255,
      alpha: CGFloat(rgba & 0xff) / 255)
  }

  static func cgColor(_ color: ChartColor) -> CGColor { self.color(color).cgColor }

  private static var fontCache: [String: UIFont] = [:]

  static func font(_ font: ChartFont, scale: CGFloat = 1) -> UIFont {
    let key = "\(font.size)-\(font.weight)-\(font.tabular == true)-\(scale)"
    if let cached = fontCache[key] { return cached }
    let weight: UIFont.Weight
    switch font.weight {
    case "medium": weight = .medium
    case "semibold": weight = .semibold
    case "bold": weight = .bold
    default: weight = .regular
    }
    let result =
      font.tabular == true
      ? UIFont.monospacedDigitSystemFont(ofSize: CGFloat(font.size) * scale, weight: weight)
      : UIFont.systemFont(ofSize: CGFloat(font.size) * scale, weight: weight)
    if fontCache.count > 64 { fontCache.removeAll(keepingCapacity: true) }
    fontCache[key] = result
    return result
  }

  /// Measured label sizes. Axis labels repeat from scene to scene and during every scroll or
  /// pinch frame; Core Text shaping is the costly part of a layout.
  private static var sizeCache: [String: CGSize] = [:]

  /// The size of `text` in `font`, rounded up to whole points.
  static func size(of text: NSAttributedString, font: ChartFont, scale: CGFloat = 1) -> CGSize {
    let key = "\(font.size)-\(font.weight)-\(font.tabular == true)-\(scale)|\(text.string)"
    if let cached = sizeCache[key] { return cached }
    let raw = text.size()
    let size = CGSize(width: ceil(raw.width), height: ceil(raw.height))
    if sizeCache.count > 1024 { sizeCache.removeAll(keepingCapacity: true) }
    sizeCache[key] = size
    return size
  }

  static func attributes(_ font: ChartFont, scale: CGFloat = 1) -> [NSAttributedString.Key: Any] {
    [.font: self.font(font, scale: scale), .foregroundColor: color(font.color)]
  }

  /// The text size multiplier for a trait collection: the body text style's Dynamic Type scale,
  /// at most 2 so axis gutters keep room for the plot.
  static func fontScale(for traits: UITraitCollection, enabled: Bool) -> CGFloat {
    guard enabled else { return 1 }
    let scale = UIFontMetrics(forTextStyle: .body).scaledValue(for: 100, compatibleWith: traits) / 100
    return min(2, max(0.5, (scale * 100).rounded() / 100))
  }

  static func apply(_ stroke: ChartStroke, to context: CGContext) {
    context.setLineWidth(CGFloat(stroke.width))
    context.setStrokeColor(cgColor(stroke.color))
    if let dash = stroke.dash, !dash.isEmpty {
      context.setLineDash(phase: 0, lengths: dash.map { CGFloat($0) })
    } else {
      context.setLineDash(phase: 0, lengths: [])
    }
    switch stroke.cap {
    case "round": context.setLineCap(.round)
    case "square": context.setLineCap(.square)
    default: context.setLineCap(.butt)
    }
    switch stroke.join {
    case "round": context.setLineJoin(.round)
    case "bevel": context.setLineJoin(.bevel)
    default: context.setLineJoin(.miter)
    }
  }

  static func gradient(_ gradient: ChartGradient) -> CGGradient? {
    let stops = gradient.stops.sorted { $0.offset < $1.offset }
    guard !stops.isEmpty else { return nil }
    let colors = stops.map { cgColor($0.color) } as CFArray
    var locations = stops.map { CGFloat(min(1, max(0, $0.offset))) }
    return CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors, locations: &locations)
  }
}
