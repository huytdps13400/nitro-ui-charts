internal import Foundation
internal import UIKit

/// Interpolates layers between scenes. A layer animates from what is on screen now, so a new scene
/// that arrives mid-animation continues smoothly instead of jumping. JavaScript provides `from`
/// for layers that appear for the first time (marks growing from their baseline); layers without a
/// compatible start fade in, and removed layers fade out.
struct ChartAnimator {
  private struct State {
    let layer: ChartLayer
    let start: [Double]?
    let target: [Double]
    let fadesIn: Bool
  }

  private struct Exiting {
    let layer: ChartLayer
    let values: [Double]
    let opacity: CGFloat
  }

  private var states: [State] = []
  private var exiting: [Exiting] = []
  private var startTime: CFTimeInterval = 0
  private var duration: Double = 0
  private var easing = "easeOut"
  private var damping = 0.9
  /// Raw progress, 0...1.
  private(set) var progress: Double = 1

  var isRunning: Bool { progress < 1 }

  mutating func setScene(_ scene: ChartSceneModel, geometry: [Double], now: CFTimeInterval, animated: Bool) {
    // The same numbers again (a scene that only changed styles or the selection): keep animating.
    if exiting.isEmpty, states.count == scene.layers.count {
      var same = true
      for (state, layer) in zip(states, scene.layers) {
        let target = layer.data.map { Array($0.values(in: geometry)) } ?? []
        guard state.layer.kind == layer.kind, state.layer.id == layer.id, state.target == target else {
          same = false
          break
        }
      }
      if same {
        states = zip(states, scene.layers).map { State(layer: $1, start: $0.start, target: $0.target, fadesIn: $0.fadesIn) }
        return
      }
    }
    let current = drawnLayers()
    var previous: [String: ChartDrawnLayer] = [:]
    for drawn in current where drawn.opacity > 0 { previous[drawn.layer.kind + ":" + drawn.layer.id] = drawn }
    var matched = Set<String>()
    var next: [State] = []
    for layer in scene.layers {
      let key = layer.kind + ":" + layer.id
      let target = layer.data.map { Array($0.values(in: geometry)) } ?? []
      let old = previous[key]
      let from = layer.from.map { Array($0.values(in: geometry)) }
      // New items: JavaScript drew the old picture in the new structure.
      if layer.morph == true, let from, compatible(from, target, kind: layer.kind) {
        if old != nil { matched.insert(key) }
        next.append(State(layer: layer, start: from, target: target, fadesIn: false))
        continue
      }
      if let old, old.opacity >= 0.999, compatible(old.values, target, kind: layer.kind) {
        matched.insert(key)
        next.append(State(layer: layer, start: old.values, target: target, fadesIn: false))
        continue
      }
      if let old, layer.kind == "labels", old.opacity >= 0.999 {
        matched.insert(key)
        next.append(State(layer: layer, start: nil, target: target, fadesIn: false))
        continue
      }
      if old == nil, let from, compatible(from, target, kind: layer.kind) {
        next.append(State(layer: layer, start: from, target: target, fadesIn: false))
        continue
      }
      next.append(State(layer: layer, start: nil, target: target, fadesIn: old != nil || animated))
    }
    var leaving: [Exiting] = []
    for drawn in current where drawn.opacity > 0.01 {
      let key = drawn.layer.kind + ":" + drawn.layer.id
      if !matched.contains(key) { leaving.append(Exiting(layer: drawn.layer, values: drawn.values, opacity: drawn.opacity)) }
    }
    states = next
    exiting = leaving
    duration = animated ? max(0, scene.animation.duration / 1000) : 0
    easing = scene.animation.easing
    damping = scene.animation.damping ?? 0.9
    startTime = now
    progress = duration > 0 ? 0 : 1
    if duration == 0 { exiting = [] }
  }

  /// Advances to `now`. Returns whether the animation still runs.
  mutating func tick(now: CFTimeInterval) -> Bool {
    guard duration > 0 else {
      progress = 1
      exiting = []
      return false
    }
    progress = min(1, max(0, (now - startTime) / duration))
    if progress >= 1 { exiting = [] }
    return progress < 1
  }

  func drawnLayers() -> [ChartDrawnLayer] {
    let eased = ease(progress)
    var out: [ChartDrawnLayer] = exiting.map { ChartDrawnLayer(layer: $0.layer, values: $0.values, opacity: $0.opacity * CGFloat(1 - progress)) }
    for state in states {
      var values = state.target
      if let start = state.start, progress < 1, start.count == values.count {
        for i in values.indices {
          let a = start[i]
          let b = values[i]
          if a.isFinite, b.isFinite { values[i] = a + (b - a) * eased }
        }
      }
      out.append(ChartDrawnLayer(layer: state.layer, values: values, opacity: state.fadesIn ? CGFloat(min(1, progress * 1.6)) : 1))
    }
    return out
  }

  /// Layers whose numbers can be interpolated: same count and, for paths, the same commands.
  private func compatible(_ a: [Double], _ b: [Double], kind: String) -> Bool {
    guard a.count == b.count, !a.isEmpty else { return false }
    guard kind == "path" else { return true }
    var i = 0
    while i < a.count {
      let command = a[i]
      guard command == b[i] else { return false }
      switch chartInt(command) {
      case 0, 1: i += 3
      case 2: i += 7
      case 3: i += 1
      default: return false
      }
    }
    return true
  }

  private func ease(_ t: Double) -> Double {
    guard t < 1 else { return 1 }
    switch easing {
    case "linear":
      return t
    case "easeInOut":
      return t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2
    case "spring":
      // A damped spring that settles by t = 1. Underdamped below a damping ratio of 1.
      let zeta = min(max(damping, 0.05), 1)
      let omega = 6.5 / zeta
      if zeta >= 0.999 {
        return 1 - (1 + omega * t) * exp(-omega * t)
      }
      let damped = omega * sqrt(1 - zeta * zeta)
      return 1 - exp(-zeta * omega * t) * (cos(damped * t) + (zeta * omega / damped) * sin(damped * t))
    default:
      return 1 - pow(1 - t, 3)
    }
  }
}
