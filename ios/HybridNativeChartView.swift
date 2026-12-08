internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// The native chart surface. JavaScript computes the scene; this view lays out axes, draws,
/// animates and handles touches. See `src/specs/NativeChartView.nitro.ts` for the contract.
final class HybridNativeChartView: HybridNativeChartViewSpec {
  typealias AllowedChildrenType = Never

  let view = ChartCanvasView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var onPlotLayout: (any Callback<(Double, Double, Double, Double, Double, Double), Void>)? {
    didSet {
      // A layout that happened before JavaScript listened would otherwise be lost.
      guard onPlotLayout != nil else { return }
      DispatchQueue.main.async { [weak self] in self?.view.reportPlot() }
    }
  }
  var onSelectionChange: (any Callback<(Double, Double, Double), Void>)?
  var onRangeSelectionChange: (any Callback<(Double, Double), Void>)?
  var onViewportChange: (any Callback<(Double, Double), Void>)?

  private let decoder = JSONDecoder()

  override init() throws {
    try super.init()
    view.onPlotLayout = { [weak self] bounds, plot in
      self?.emit(self?.onPlotLayout, (Double(bounds.width), Double(bounds.height), Double(plot.minX), Double(plot.minY), Double(plot.width), Double(plot.height)))
    }
    view.onSelectionChange = { [weak self] slot, point in
      self?.emit(self?.onSelectionChange, (Double(slot), Double(point.x), Double(point.y)))
    }
    view.onRangeSelectionChange = { [weak self] start, end in
      self?.emit(self?.onRangeSelectionChange, (Double(start), Double(end)))
    }
    view.onViewportChange = { [weak self] start, end in
      self?.emit(self?.onViewportChange, (start, end))
    }
  }

  func measure() throws -> [Double] {
    guard let (bounds, plot) = view.measure() else { return [] }
    return [Double(bounds.width), Double(bounds.height), Double(plot.minX), Double(plot.minY), Double(plot.width), Double(plot.height)]
  }

  func dispose() {
    view.teardown()
  }

  func setScene(scene: String, geometry: [Double]) throws {
    let model: ChartSceneModel
    do {
      model = try decoder.decode(ChartSceneModel.self, from: Data(scene.utf8))
    } catch {
      throw RuntimeError("nitro-ui-charts: invalid scene: \(error)")
    }
    view.setScene(model, geometry: geometry)
  }

  func select(index: Double) throws {
    view.select(chartInt(index))
  }

  func setCallout(content: String) throws {
    if content.isEmpty {
      view.setCallout(nil)
      return
    }
    view.setCallout(try? decoder.decode(ChartCalloutContent.self, from: Data(content.utf8)))
  }

  func setAccessibilityValue(value: String) throws {
    view.setAccessibilityValue(value.isEmpty ? nil : value)
  }

  private func emit<Arguments>(_ callback: (any Callback<Arguments, Void>)?, _ arguments: Arguments) {
    guard let callback else { return }
    do {
      try callback.callSync(arguments)
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
