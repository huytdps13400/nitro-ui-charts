internal import Foundation

// The scene JavaScript sends (`src/core/scene.ts` is the source of truth). Numbers that are arrays
// live in the geometry array and are referenced by `ChartRange`. Colors are 0xRRGGBBAA.

/// `Int(Double)` traps on NaN, infinities and values past `Int.max`; scene numbers come from
/// JavaScript and may be any of these. Non-finite values become `fallback`.
@inline(__always)
func chartInt(_ value: Double, fallback: Int = -1) -> Int {
  guard value.isFinite else { return fallback }
  return Int(max(-1e15, min(1e15, value)))
}

struct ChartRange: Decodable, Equatable {
  let offset: Int
  let length: Int

  init(from decoder: Decoder) throws {
    var container = try decoder.unkeyedContainer()
    // Never negative, so every `index < geometry.count` check is also a full bounds check.
    offset = max(0, chartInt(try container.decode(Double.self), fallback: 0))
    length = max(0, chartInt(try container.decode(Double.self), fallback: 0))
  }

  func values(in geometry: [Double]) -> ArraySlice<Double> {
    let start = max(0, min(offset, geometry.count))
    let end = max(start, min(offset + length, geometry.count))
    return geometry[start..<end]
  }
}

/// A color decoded from a JSON number. Lenient: any finite number is truncated to 32 bits.
struct ChartColor: Decodable, Equatable {
  let rgba: UInt32

  init(_ rgba: UInt32) { self.rgba = rgba }

  init(from decoder: Decoder) throws {
    let value = try decoder.singleValueContainer().decode(Double.self)
    rgba = UInt32(truncatingIfNeeded: chartInt(value, fallback: 0))
  }

  init(number: Double) {
    rgba = UInt32(truncatingIfNeeded: chartInt(number, fallback: 0))
  }

  var alpha: Double { Double(rgba & 0xff) / 255 }
}

struct ChartGradient: Decodable {
  let from: [Double]
  let to: [Double]
  let stops: [ChartGradientStop]
}

struct ChartGradientStop: Decodable {
  let offset: Double
  let color: ChartColor

  init(from decoder: Decoder) throws {
    var container = try decoder.unkeyedContainer()
    offset = try container.decode(Double.self)
    color = try container.decode(ChartColor.self)
  }
}

struct ChartStroke: Decodable {
  let color: ChartColor
  let gradient: ChartGradient?
  let width: Double
  let dash: [Double]?
  let cap: String?
  let join: String?
}

enum ChartFill: Decodable {
  case solid(ChartColor)
  case linear(ChartGradient)

  private enum Keys: String, CodingKey { case type, color }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: Keys.self)
    if try container.decode(String.self, forKey: .type) == "linear" {
      self = .linear(try ChartGradient(from: decoder))
    } else {
      self = .solid(try container.decode(ChartColor.self, forKey: .color))
    }
  }
}

struct ChartFont: Decodable {
  let size: Double
  let weight: String
  let color: ChartColor
  let tabular: Bool?
}

struct ChartAxisTitle: Decodable {
  let text: String
  let font: ChartFont
}

struct ChartAxis: Decodable {
  let position: String
  let ticks: ChartRange
  let labels: [String]
  let font: ChartFont
  let labelGap: Double
  let line: ChartStroke?
  let grid: ChartStroke?
  let tickLength: Double?
  let tickStroke: ChartStroke?
  let hideOverlapping: Bool
  let minLabelGap: Double
  let size: Double?
  let inside: Bool?
  let title: ChartAxisTitle?

  var isVertical: Bool { position == "left" || position == "right" }
}

struct ChartLabelItem: Decodable {
  let x: Double
  let y: Double
  let text: String
  let dx: Double?
  let dy: Double?
  let align: String?
  let baseline: String?
  let font: ChartFont
  let background: ChartColor?
  let padding: Double?
  let radius: Double?
}

/// One drawable layer. Kind-specific fields are optional; `kind` says which are set.
struct ChartLayer: Decodable {
  let kind: String
  let id: String
  let clip: Bool
  let opacity: Double?
  let space: String
  // path
  let d: ChartRange?
  let stroke: ChartStroke?
  let fill: ChartFill?
  // rects
  let r: ChartRange?
  let horizontal: Bool?
  let colors: ChartRange?
  let radius: Double?
  let radiusBase: Bool?
  let minLength: Double?
  // points
  let p: ChartRange?
  let sizes: ChartRange?
  let color: ChartColor?
  let shape: String?
  // segments
  let s: ChartRange?
  // labels
  let items: [ChartLabelItem]?
  let keepInside: Bool?
  // animation
  let from: ChartRange?
  /// Animate from `from` even when the drawn layer could animate itself.
  let morph: Bool?

  /// The animated numbers of this layer.
  var data: ChartRange? {
    switch kind {
    case "path": return d
    case "rects": return r
    case "points": return p
    case "segments": return s
    default: return nil
    }
  }
}

struct ChartMarker: Decodable {
  let values: ChartRange
  let color: ChartColor
  let radius: Double
  let ringColor: ChartColor
  let ringWidth: Double
}

struct ChartBandHighlight: Decodable {
  let thickness: Double
  let color: ChartColor
}

struct ChartCrosshair: Decodable {
  let x: ChartStroke?
  let y: ChartStroke?
}

struct ChartSector: Decodable {
  let angles: ChartRange
  let inner: Double
  let outer: Double
}

struct ChartCalloutStyle: Decodable {
  let background: ChartColor
  let titleColor: ChartColor
  let textColor: ChartColor
  let secondaryColor: ChartColor
  let fontSize: Double
  let radius: Double
  let placement: String
}

struct ChartInteraction: Decodable {
  let mode: String
  let positions: ChartRange?
  let positions2: ChartRange?
  let activation: String
  let longPressMs: Double
  let crosshair: ChartCrosshair?
  let band: ChartBandHighlight?
  let callout: ChartCalloutStyle?
  let markers: [ChartMarker]
  let haptics: Bool
  let persist: Bool
  let range: Bool
  let maxDistance: Double?
  let rangeFill: ChartColor?
  let sector: ChartSector?
}

/// The visible window of a zoomable chart along one plot axis.
struct ChartViewport: Decodable, Equatable {
  let axis: String
  let start: Double
  let end: Double
  let scrollable: Bool
  let zoomable: Bool
  let doubleTapReset: Bool
  let minSpan: Double
  let revision: Double
}

struct ChartAnimation: Decodable {
  let duration: Double
  let easing: String
  let damping: Double?
}

struct ChartAccessibilitySeries: Decodable {
  let name: String
  let x: ChartRange
  let y: ChartRange
}

struct ChartAccessibilityXAxis: Decodable {
  let title: String
  let kind: String
  let min: Double
  let max: Double
  let categories: [String]?
}

struct ChartAccessibilityYAxis: Decodable {
  let title: String
  let min: Double
  let max: Double
}

struct ChartAccessibility: Decodable {
  let label: String
  let summary: String?
  let xAxis: ChartAccessibilityXAxis
  let yAxis: ChartAccessibilityYAxis
  let series: [ChartAccessibilitySeries]
  let values: [String]?
}

struct ChartSceneModel: Decodable {
  let version: Int
  let insets: [Double]
  let plotBackground: ChartColor?
  let axes: [ChartAxis]
  let layers: [ChartLayer]
  let interaction: ChartInteraction
  let animation: ChartAnimation
  let accessibility: ChartAccessibility?
  let viewport: ChartViewport?
  let rtl: Bool

  static let empty = ChartSceneModel(
    version: 1,
    insets: [0, 0, 0, 0],
    plotBackground: nil,
    axes: [],
    layers: [],
    interaction: ChartInteraction(
      mode: "none", positions: nil, positions2: nil, activation: "pan", longPressMs: 250, crosshair: nil, band: nil,
      callout: nil, markers: [], haptics: false, persist: false, range: false, maxDistance: nil, rangeFill: nil, sector: nil),
    animation: ChartAnimation(duration: 0, easing: "linear", damping: nil),
    accessibility: nil,
    viewport: nil,
    rtl: false)
}

struct ChartCalloutRow: Decodable {
  let color: ChartColor
  let name: String
  let value: String
}

struct ChartCalloutContent: Decodable {
  let title: String
  let rows: [ChartCalloutRow]
}
