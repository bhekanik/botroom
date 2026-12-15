import Foundation

public struct PerformancePose: Hashable, Sendable {
  public var aim: (x: Double, y: Double)
  public var roll: Double
  public var scale: Double
  public static let neutral = PerformancePose(aim: (0, 0), roll: 0, scale: 1)

  public static func == (l: Self, r: Self) -> Bool { l.aim == r.aim && l.roll == r.roll && l.scale == r.scale }
  public func hash(into h: inout Hasher) { h.combine(aim.x); h.combine(aim.y); h.combine(roll); h.combine(scale) }
}

public struct Beat: Sendable {
  public enum Kind: String, Sendable { case look, tilt, lean, rock, eyes }
  public var kind: Kind
  public var start: Double
  public var move: Double
  public var hold: Double
  public var to: PerformancePose
  public var expression: Expression
}

public struct PerformanceFrame: Sendable {
  public var pose: PerformancePose
  public var expression: Expression
  public var spinStart: Double?
  public var moving: Bool
}

public enum Performance {
  public static func performs(_ state: ActivityState) -> Bool { [.thinking, .writing, .working].contains(state) }

  static func others(_ state: ActivityState) -> [Expression] {
    switch state {
    case .thinking: [.glance, .rest, .squint]
    case .writing: [.focus]
    case .working: [.down, .glance, .wide]
    default: []
    }
  }

  public static let beatMoveMs = 180.0
  static let rockRollMs = 380.0
  static let rockRolls = [-10.0, 10, -10]
  public static let turnMs = 700.0
  static let arrivalTurnMs = 300.0
  static let turnEvery = (6000.0, 9000.0)
  static let turnGapMs = 3000.0
  static let turnExpressionMs = 1000.0
  static let firstBeatMs = arrivalTurnMs + turnMs
  static let kinds: [(Beat.Kind, Double)] = [(.look, 3), (.tilt, 2), (.lean, 1), (.rock, 1), (.eyes, 2)]

  public static func beats(seed: String, state: ActivityState, until: Double) -> [Beat] {
    var random = Mulberry32(seed: FaceSeed.fnv1a(seed))
    func rand() -> Double { random.next() }
    func between(_ lo: Double, _ hi: Double) -> Double { lo + rand() * (hi - lo) }
    let own = state.pose.expression
    let others = others(state)
    var out: [Beat] = []
    var at = firstBeatMs
    var pose = PerformancePose.neutral
    var last: Beat.Kind?
    while at <= until {
      let allowed = kinds.filter { ($0.0 != last || $0.0 == .look) && ($0.0 != .eyes || !others.isEmpty) }
      var r = rand() * allowed.reduce(0) { $0 + $1.1 }
      var kind = allowed[allowed.count - 1].0
      for (k, w) in allowed {
        r -= w
        if r < 0 { kind = k; break }
      }
      var hold = between(500, 1200)
      var move = beatMoveMs
      var expression = own
      let to: PerformancePose
      switch kind {
      case .look:
        let x = between(-1, 1)
        to = PerformancePose(aim: (x, between(-1, 1)), roll: 0, scale: 1)
      case .tilt:
        let side: Double = rand() < 0.5 ? -1 : 1
        to = PerformancePose(aim: pose.aim, roll: side * between(6, 12), scale: 1)
      case .lean:
        to = PerformancePose(aim: (0.9, 0.5), roll: 20, scale: 0.85)
        hold = between(800, 1200)
      case .rock:
        to = PerformancePose(aim: pose.aim, roll: rockRolls[rockRolls.count - 1], scale: 1)
        move = rockRollMs
        hold = 0
      case .eyes:
        to = PerformancePose(aim: pose.aim, roll: 0, scale: 1)
        expression = others[Int((rand() * Double(others.count)).rounded(.down))]
      }
      out.append(Beat(kind: kind, start: at, move: move, hold: hold, to: to, expression: expression))
      at += (kind == .rock ? Double(rockRolls.count) * move : move) + hold
      pose = to
      last = kind
    }
    return out
  }

  public static func turns(seed: String, until: Double, wordChanges: [Double] = []) -> [Double] {
    var random = Mulberry32(seed: FaceSeed.fnv1a(seed) ^ 0x9e37_79b9)
    var changes = wordChanges.sorted()[...]
    var out: [Double] = []
    var next = arrivalTurnMs
    while true {
      while let change = changes.first, change < next {
        changes.removeFirst()
        if let last = out.last, change - last >= turnGapMs {
          next = change
          break
        }
      }
      if next > until { return out }
      out.append(next)
      next += turnEvery.0 + random.next() * (turnEvery.1 - turnEvery.0)
    }
  }

  static func easeInOut(_ t: Double) -> Double { t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t) }
  static func mix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
  static func mix(_ a: PerformancePose, _ b: PerformancePose, _ t: Double) -> PerformancePose {
    PerformancePose(aim: (mix(a.aim.x, b.aim.x, t), mix(a.aim.y, b.aim.y, t)), roll: mix(a.roll, b.roll, t), scale: mix(a.scale, b.scale, t))
  }

  public static func frame(_ state: ActivityState, at t: Double, beats: [Beat], turns: [Double]) -> PerformanceFrame {
    var expression = state.pose.expression
    var pose = PerformancePose.neutral
    var moving = false
    var lo = 0, hi = beats.count
    while lo < hi {
      let mid = (lo + hi) / 2
      if beats[mid].start <= t { lo = mid + 1 } else { hi = mid }
    }
    if lo > 0 {
      let beat = beats[lo - 1]
      let from = lo > 1 ? beats[lo - 2].to : .neutral
      expression = beat.expression
      let elapsed = t - beat.start
      if beat.kind == .rock {
        let roll = min(Int((elapsed / beat.move).rounded(.down)), rockRolls.count - 1)
        let start = roll == 0 ? from.roll : rockRolls[roll - 1]
        let p = min((elapsed - Double(roll) * beat.move) / beat.move, 1)
        pose = beat.to
        pose.roll = mix(start, rockRolls[roll], easeInOut(p))
        moving = elapsed < Double(rockRolls.count) * beat.move
      } else {
        let p = min(elapsed / beat.move, 1)
        pose = mix(from, beat.to, easeInOut(p))
        moving = p < 1
      }
    }
    var spinStart: Double?
    for start in turns {
      if start > t { break }
      if t < start + turnMs {
        spinStart = start
        moving = true
      }
      if t >= start + turnMs / 2 && t < start + turnMs + turnExpressionMs { expression = turnExpression(state, start) }
    }
    return PerformanceFrame(pose: pose, expression: expression, spinStart: spinStart, moving: moving)
  }

  static func turnExpression(_ state: ActivityState, _ turnStart: Double) -> Expression {
    let others = others(state)
    return others.isEmpty ? state.pose.expression : others[Int((turnStart / 7).rounded(.down)) % others.count]
  }
}
