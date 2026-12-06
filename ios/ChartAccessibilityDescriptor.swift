internal import Accessibility
internal import Foundation

/// Builds the Audio Graph descriptor (`AXChartDescriptor`) VoiceOver uses to play and explore
/// the chart's data.
enum ChartAccessibilityDescriptor {
  static func make(_ a11y: ChartAccessibility, geometry: [Double]) -> AXChartDescriptor? {
    guard !a11y.series.isEmpty else { return nil }
    let categories = a11y.xAxis.categories ?? []
    let xAxis: any AXDataAxisDescriptor
    if a11y.xAxis.kind == "category", !categories.isEmpty {
      xAxis = AXCategoricalDataAxisDescriptor(title: a11y.xAxis.title, categoryOrder: categories)
    } else {
      let lo = min(a11y.xAxis.min, a11y.xAxis.max)
      let hi = max(a11y.xAxis.min, a11y.xAxis.max, lo + 1e-9)
      xAxis = AXNumericDataAxisDescriptor(title: a11y.xAxis.title, range: lo...hi, gridlinePositions: []) { value in
        String(format: "%g", value)
      }
    }
    let ylo = min(a11y.yAxis.min, a11y.yAxis.max)
    let yhi = max(a11y.yAxis.min, a11y.yAxis.max, ylo + 1e-9)
    let yAxis = AXNumericDataAxisDescriptor(title: a11y.yAxis.title, range: ylo...yhi, gridlinePositions: []) { value in
      String(format: "%g", value)
    }
    let series = a11y.series.map { s -> AXDataSeriesDescriptor in
      let xs = Array(s.x.values(in: geometry))
      let ys = Array(s.y.values(in: geometry))
      var points: [AXDataPoint] = []
      points.reserveCapacity(min(xs.count, ys.count))
      for i in 0..<min(xs.count, ys.count) where ys[i].isFinite {
        if a11y.xAxis.kind == "category" {
          let index = chartInt(xs[i])
          guard index >= 0, index < categories.count else { continue }
          points.append(AXDataPoint(x: categories[index], y: ys[i]))
        } else {
          points.append(AXDataPoint(x: xs[i], y: ys[i]))
        }
      }
      return AXDataSeriesDescriptor(name: s.name, isContinuous: a11y.xAxis.kind != "category", dataPoints: points)
    }
    return AXChartDescriptor(title: a11y.label, summary: a11y.summary, xAxis: xAxis, yAxis: yAxis, additionalAxes: [], series: series)
  }
}
