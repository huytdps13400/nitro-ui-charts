internal import Foundation

// The scene JavaScript sends (`src/core/scene.ts` is the source of truth). Numbers that are arrays
// live in the geometry array and are referenced by `ChartRange`. Colors are 0xRRGGBBAA.
//
// Decoding is lenient, like Android's: a missing field, a `null` (JSON's `NaN`) or a value of the
// wrong type takes the default below instead of rejecting the whole scene. The decoders live in
// extensions so the memberwise initializers stay available.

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

  static let empty = ChartRange(offset: 0, length: 0)

  init(offset: Int, length: Int) {
    // Never negative, so every `index < geometry.count` check is also a full bounds check.
    self.offset = max(0, offset)
    self.length = max(0, length)
  }

  init(from decoder: Decoder) throws {
    let pair = try decoder.singleValueContainer().decode([Double?].self)
    self.init(
      offset: chartInt(pair.first.flatMap { $0 } ?? 0, fallback: 0),
      length: chartInt(pair.count > 1 ? pair[1] ?? 0 : 0, fallback: 0))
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
    let value = (try? decoder.singleValueContainer().decode(Double.self)) ?? 0
    rgba = UInt32(truncatingIfNeeded: chartInt(value, fallback: 0))
  }

  init(number: Double) {
    rgba = UInt32(truncatingIfNeeded: chartInt(number, fallback: 0))
  }

  var alpha: Double { Double(rgba & 0xff) / 255 }
}

extension KeyedDecodingContainer {
  /// The value at `key`, or nil when it is missing, `null` or not a `T`.
  func value<T: Decodable>(_ key: Key) -> T? { (try? decodeIfPresent(T.self, forKey: key)) ?? nil }
  func number(_ key: Key, _ fallback: Double) -> Double { value(key) ?? fallback }
  func string(_ key: Key, _ fallback: String) -> String { value(key) ?? fallback }
  func bool(_ key: Key, _ fallback: Bool) -> Bool { value(key) ?? fallback }
  func color(_ key: Key, _ fallback: UInt32) -> ChartColor { value(key) ?? ChartColor(fallback) }
  func range(_ key: Key) -> ChartRange { value(key) ?? .empty }
  func list<T: Decodable>(_ key: Key) -> [T] { value(key) ?? [] }
  func font(_ key: Key) -> ChartFont { value(key) ?? .fallback }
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
    let pair = try decoder.singleValueContainer().decode([Double?].self)
    offset = pair.first.flatMap { $0 } ?? 0
    color = ChartColor(number: pair.count > 1 ? pair[1] ?? 0 : 0)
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
    if container.string(.type, "solid") == "linear" {
      self = .linear(try ChartGradient(from: decoder))
    } else {
      self = .solid(container.color(.color, 0))
    }
  }
}

struct ChartFont: Decodable {
  let size: Double
  let weight: String
  let color: ChartColor
  let tabular: Bool?

  static let fallback = ChartFont(size: 11, weight: "regular", color: ChartColor(0x8888_88ff), tabular: nil)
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
  /// Slots VoiceOver steps through; the spoken value comes from `setAccessibilityValue`.
  let valueCount: Int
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
  /// Whether text follows the system text size (Dynamic Type).
  let fontScaling: Bool

  static let defaultInteraction = ChartInteraction(
    mode: "none", positions: nil, positions2: nil, activation: "pan", longPressMs: 250, crosshair: nil, band: nil,
    callout: nil, markers: [], haptics: true, persist: false, range: false, maxDistance: nil, rangeFill: nil, sector: nil)

  static let empty = ChartSceneModel(
    version: 1,
    insets: [0, 0, 0, 0],
    plotBackground: nil,
    axes: [],
    layers: [],
    interaction: ChartInteraction(
      mode: "none", positions: nil, positions2: nil, activation: "pan", longPressMs: 250, crosshair: nil, band: nil,
      callout: nil, markers: [], haptics: false, persist: false, range: false, maxDistance: nil, rangeFill: nil, sector: nil),
    animation: ChartAnimation(duration: 0, easing: "easeOut", damping: nil),
    accessibility: nil,
    viewport: nil,
    rtl: false,
    fontScaling: true)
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

// MARK: Lenient decoding (defaults match Android's `ChartScene.kt`)

extension ChartGradient {
  private enum CodingKeys: String, CodingKey {
    case from, to, stops
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    from = c.value(.from) ?? [0, 0]
    to = c.value(.to) ?? [0, 1]
    stops = c.list(.stops)
  }
}

extension ChartStroke {
  private enum CodingKeys: String, CodingKey {
    case color, gradient, width, dash, cap, join
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    color = c.color(.color, 0)
    gradient = c.value(.gradient)
    width = c.number(.width, 1)
    dash = c.value(.dash)
    cap = c.value(.cap)
    join = c.value(.join)
  }
}

extension ChartFont {
  private enum CodingKeys: String, CodingKey {
    case size, weight, color, tabular
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    size = c.number(.size, 11)
    weight = c.string(.weight, "regular")
    color = c.color(.color, 0x8888_88ff)
    tabular = c.value(.tabular)
  }
}

extension ChartAxisTitle {
  private enum CodingKeys: String, CodingKey {
    case text, font
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    text = c.string(.text, "")
    font = c.font(.font)
  }
}

extension ChartAxis {
  private enum CodingKeys: String, CodingKey {
    case position, ticks, labels, font, labelGap, line, grid, tickLength, tickStroke, hideOverlapping, minLabelGap, size, inside, title
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    position = c.string(.position, "bottom")
    ticks = c.range(.ticks)
    labels = c.list(.labels)
    font = c.font(.font)
    labelGap = c.number(.labelGap, 6)
    line = c.value(.line)
    grid = c.value(.grid)
    tickLength = c.value(.tickLength)
    tickStroke = c.value(.tickStroke)
    hideOverlapping = c.bool(.hideOverlapping, true)
    minLabelGap = c.number(.minLabelGap, 8)
    size = c.value(.size)
    inside = c.value(.inside)
    title = c.value(.title)
  }
}

extension ChartLabelItem {
  private enum CodingKeys: String, CodingKey {
    case x, y, text, dx, dy, align, baseline, font, background, padding, radius
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    x = c.number(.x, 0)
    y = c.number(.y, 0)
    text = c.string(.text, "")
    dx = c.value(.dx)
    dy = c.value(.dy)
    align = c.value(.align)
    baseline = c.value(.baseline)
    font = c.font(.font)
    background = c.value(.background)
    padding = c.value(.padding)
    radius = c.value(.radius)
  }
}

extension ChartLayer {
  private enum CodingKeys: String, CodingKey {
    case kind, id, clip, opacity, space, d, stroke, fill, r, horizontal, colors, radius, radiusBase, minLength, p, sizes, color, shape, s, items, keepInside, from, morph
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    kind = c.string(.kind, "")
    id = c.string(.id, "")
    clip = c.bool(.clip, false)
    opacity = c.value(.opacity)
    space = c.string(.space, "plot")
    d = c.value(.d)
    stroke = c.value(.stroke)
    fill = c.value(.fill)
    r = c.value(.r)
    horizontal = c.value(.horizontal)
    colors = c.value(.colors)
    radius = c.value(.radius)
    radiusBase = c.value(.radiusBase)
    minLength = c.value(.minLength)
    p = c.value(.p)
    sizes = c.value(.sizes)
    color = c.value(.color)
    shape = c.value(.shape)
    s = c.value(.s)
    items = c.value(.items)
    keepInside = c.value(.keepInside)
    from = c.value(.from)
    morph = c.value(.morph)
  }
}

extension ChartMarker {
  private enum CodingKeys: String, CodingKey {
    case values, color, radius, ringColor, ringWidth
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    values = c.range(.values)
    color = c.color(.color, 0)
    radius = c.number(.radius, 4)
    ringColor = c.color(.ringColor, 0xffff_ffff)
    ringWidth = c.number(.ringWidth, 2)
  }
}

extension ChartBandHighlight {
  private enum CodingKeys: String, CodingKey {
    case thickness, color
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    thickness = c.number(.thickness, 0)
    color = c.color(.color, 0)
  }
}

extension ChartCrosshair {
  private enum CodingKeys: String, CodingKey {
    case x, y
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    x = c.value(.x)
    y = c.value(.y)
  }
}

extension ChartSector {
  private enum CodingKeys: String, CodingKey {
    case angles, inner, outer
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    angles = c.range(.angles)
    inner = c.number(.inner, 0)
    outer = c.number(.outer, 1)
  }
}

extension ChartCalloutStyle {
  private enum CodingKeys: String, CodingKey {
    case background, titleColor, textColor, secondaryColor, fontSize, radius, placement
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    background = c.color(.background, 0x1118_27ff)
    titleColor = c.color(.titleColor, 0x9ca3_afff)
    textColor = c.color(.textColor, 0xffff_ffff)
    secondaryColor = c.color(.secondaryColor, 0x9ca3_afff)
    fontSize = c.number(.fontSize, 12)
    radius = c.number(.radius, 8)
    placement = c.string(.placement, "top")
  }
}

extension ChartInteraction {
  private enum CodingKeys: String, CodingKey {
    case mode, positions, positions2, activation, longPressMs, crosshair, band, callout, markers, haptics, persist, range, maxDistance, rangeFill, sector
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    mode = c.string(.mode, "none")
    positions = c.value(.positions)
    positions2 = c.value(.positions2)
    activation = c.string(.activation, "pan")
    longPressMs = c.number(.longPressMs, 250)
    crosshair = c.value(.crosshair)
    band = c.value(.band)
    callout = c.value(.callout)
    markers = c.list(.markers)
    haptics = c.bool(.haptics, true)
    persist = c.bool(.persist, false)
    range = c.bool(.range, false)
    maxDistance = c.value(.maxDistance)
    rangeFill = c.value(.rangeFill)
    sector = c.value(.sector)
  }
}

extension ChartViewport {
  private enum CodingKeys: String, CodingKey {
    case axis, start, end, scrollable, zoomable, doubleTapReset, minSpan, revision
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    axis = c.string(.axis, "x")
    start = c.number(.start, 0)
    end = c.number(.end, 1)
    scrollable = c.bool(.scrollable, true)
    zoomable = c.bool(.zoomable, true)
    doubleTapReset = c.bool(.doubleTapReset, true)
    minSpan = c.number(.minSpan, 0.01)
    revision = c.number(.revision, 0)
  }
}

extension ChartAnimation {
  private enum CodingKeys: String, CodingKey {
    case duration, easing, damping
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    duration = c.number(.duration, 0)
    easing = c.string(.easing, "easeOut")
    damping = c.value(.damping)
  }
}

extension ChartAccessibilitySeries {
  private enum CodingKeys: String, CodingKey {
    case name, x, y
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    name = c.string(.name, "")
    x = c.range(.x)
    y = c.range(.y)
  }
}

extension ChartAccessibilityXAxis {
  private enum CodingKeys: String, CodingKey {
    case title, kind, min, max, categories
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    title = c.string(.title, "")
    kind = c.string(.kind, "number")
    min = c.number(.min, 0)
    max = c.number(.max, 0)
    categories = c.value(.categories)
  }
}

extension ChartAccessibilityYAxis {
  private enum CodingKeys: String, CodingKey {
    case title, min, max
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    title = c.string(.title, "")
    min = c.number(.min, 0)
    max = c.number(.max, 0)
  }
}

extension ChartAccessibility {
  private enum CodingKeys: String, CodingKey {
    case label, summary, xAxis, yAxis, series, valueCount
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    label = c.string(.label, "")
    summary = c.value(.summary)
    xAxis = c.value(.xAxis) ?? ChartAccessibilityXAxis(title: "", kind: "number", min: 0, max: 0, categories: nil)
    yAxis = c.value(.yAxis) ?? ChartAccessibilityYAxis(title: "", min: 0, max: 0)
    series = c.list(.series)
    valueCount = max(0, chartInt((c.value(.valueCount) as Double?) ?? 0, fallback: 0))
  }
}

extension ChartSceneModel {
  private enum CodingKeys: String, CodingKey {
    case version, insets, plotBackground, axes, layers, interaction, animation, accessibility, viewport, rtl, fontScaling
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    version = c.value(.version) ?? 1
    insets = c.value(.insets) ?? [0, 0, 0, 0]
    plotBackground = c.value(.plotBackground)
    axes = c.list(.axes)
    layers = c.list(.layers)
    interaction = c.value(.interaction) ?? ChartSceneModel.defaultInteraction
    animation = c.value(.animation) ?? ChartAnimation(duration: 0, easing: "easeOut", damping: nil)
    accessibility = c.value(.accessibility)
    viewport = c.value(.viewport)
    rtl = c.bool(.rtl, false)
    fontScaling = c.bool(.fontScaling, true)
  }
}

extension ChartCalloutRow {
  private enum CodingKeys: String, CodingKey {
    case color, name, value
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    color = c.color(.color, 0)
    name = c.string(.name, "")
    value = c.string(.value, "")
  }
}

extension ChartCalloutContent {
  private enum CodingKeys: String, CodingKey {
    case title, rows
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    title = c.string(.title, "")
    rows = c.list(.rows)
  }
}
