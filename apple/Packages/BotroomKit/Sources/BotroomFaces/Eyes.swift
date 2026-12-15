// Adapted from milind-soni/OpenMausBot src/components/cursor-face-data.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import Foundation

public struct FacePoint: Hashable, Sendable {
  public var x: Double, y: Double
  public init(_ x: Double, _ y: Double) { (self.x, self.y) = (x, y) }
}

public typealias Ring = [FacePoint]

public enum Side: Sendable { case left, right }

public enum Expression: String, CaseIterable, Sendable {
  case rest, glance, blink, up, down, happy, sad, sleepy, asleep, wide, wink, squint, focus, bored, plead, closed
}

public struct EyeParams: Sendable {
  var w: Double, h: Double
  var r: Double
  var tilt: Double
  var arc: Double
  var dx: Double, dy: Double
  var lid: Double
  var lidTilt: Double
  var taper: Double
  var weight: Double
}

public enum Eyes {
  public static let faceBox = 228.541
  public static let faceCentre = FacePoint(faceBox / 2, faceBox / 2)
  public static let ringPoints = 48
  public static let gazeTravel = (x: 20.0, y: 12.0)
  static let layoutSpacing = 0.28
  static let layoutLine = 0.48

  private static func base(w: Double, h: Double, taper: Double = 0.12) -> EyeParams {
    EyeParams(w: w, h: h, r: 1, tilt: 0, arc: 0, dx: 0, dy: 0, lid: 0, lidTilt: 0, taper: taper, weight: 0.42)
  }

  static func styleRest(_ style: EyeStyle) -> EyeParams {
    switch style {
    case .pill: base(w: 0.15, h: 0.33)
    case .round: base(w: 0.18, h: 0.18 * 1.2)
    case .slit: base(w: 0.2, h: 0.2 * 0.5, taper: 0)
    }
  }

  static let maxDrawnWidth = layoutSpacing * 0.8

  static func recipe(_ expression: Expression, _ rest: EyeParams, _ side: Side) -> EyeParams {
    var p = rest
    switch expression {
    case .rest, .glance: break
    case .blink: p.lid = 1
    case .up:
      if side == .left { p.h = rest.h * 1.06; p.dy = -0.035 } else { p.h = rest.h * 0.92; p.dy = -0.06; p.lid = 0.4; p.lidTilt = -16 }
    case .down: p.w = rest.w * 1.45; p.h = rest.h * 0.34; p.dy = 0.06; p.taper = 0
    case .focus: p.h = rest.h * 0.95; p.dy = 0.02; p.lid = 0.34; p.lidTilt = -32
    case .bored: p.lid = 0.62; p.dy = 0.02
    case .plead: p.w = rest.w * 1.35; p.h = rest.h * 0.86; p.dy = -0.01; p.taper = 0
    case .happy: p.arc = -1; p.w = rest.w * 0.82; p.h = rest.h * 0.5; p.weight = 0.7
    case .sad: p.h = rest.h * 1.02; p.dy = 0.05; p.lid = 0.42; p.lidTilt = 32; p.tilt = 8
    case .sleepy: p.lid = 0.55
    case .closed: p.w = 0.17; p.h = 0.042; p.dy = 0.01; p.taper = 0
    case .asleep: p.arc = 1; p.w = rest.w * 0.78; p.h = rest.h * 0.46; p.dy = 0.06; p.weight = 0.55
    case .wide: p.w = rest.w * 1.35; p.h = rest.h * 1.1
    case .squint: p.h = rest.h * 0.6; p.tilt = -6
    case .wink: return side == .left ? rest : recipe(.happy, rest, side)
    }
    return p
  }

  public static func gaze(_ expression: Expression) -> (right: Double, down: Double) {
    switch expression {
    case .rest, .glance, .blink, .wide, .wink, .squint: (0, 0)
    case .sleepy: (0, 2)
    case .up: (-14, -10)
    case .down: (-6, 12)
    case .focus: (-6, 7)
    case .bored: (14, 1)
    case .plead: (-22, -3)
    case .happy: (0, -2)
    case .sad: (4, 14)
    case .closed: (-6, 0)
    case .asleep: (4, 8)
    }
  }

  static func expressionParams(_ style: EyeStyle, _ expression: Expression, _ side: Side) -> EyeParams {
    var p = recipe(expression, styleRest(style), side)
    let drawn = 1 + 0.9 * min(abs(p.arc), 1)
    if p.w * drawn > maxDrawnWidth { p.w = maxDrawnWidth / drawn }
    return p
  }

  static let dense = 240

  static func eyeRing(_ p: EyeParams, _ side: Side) -> Ring {
    let unitW = p.w * faceBox
    let unitH = p.h * faceBox
    let bend = min(abs(p.arc), 1)
    let crescent = p.weight * unitW

    let width = unitW * (1 + 0.9 * bend)
    let thick = unitH + (crescent - unitH) * bend
    let depth = bend * max(unitH - thick, 0.35 * unitW)
    let radius = (min(max(p.r, 0), 1) * min(width, thick)) / 2
    let half = width / 2
    let flat = half - radius
    let sign: Double = p.arc > 0 ? 1 : p.arc < 0 ? -1 : 0

    func capDepth(_ x: Double) -> Double {
      let over = abs(x) - flat
      return over <= 0 ? 0 : radius - (max(radius * radius - over * over, 0)).squareRoot()
    }
    func centreLine(_ x: Double) -> Double {
      let u = x / half
      return sign * depth * (1 - u * u - 0.5)
    }

    var xs: [Double] = []
    xs.reserveCapacity(dense + 1)
    for k in 0...dense { xs.append(half * sin(-Double.pi / 2 + (Double.pi * Double(k)) / Double(dense))) }
    var tops = xs.map { x in centreLine(x) - (thick - 2 * capDepth(x)) / 2 }
    let bottoms = xs.map { x in centreLine(x) + (thick - 2 * capDepth(x)) / 2 }
    var topsX = xs
    var bottomsX = xs

    let lid = min(max(p.lid, 0), 1)
    if lid > 0 {
      let highest = tops.min()!
      let lowest = bottoms.max()!
      let lidY = highest + lid * (lowest - highest)
      let outward: Double = side == .left ? -1 : 1
      let slope = tan((p.lidTilt * Double.pi) / 180) * outward
      for k in tops.indices {
        let line = lidY + slope * xs[k]
        tops[k] = min(max(tops[k], line), bottoms[k])
      }
    }

    let taper = min(max(p.taper, 0), 0.5)
    if taper > 0 {
      let highest = tops.min()!
      let lowest = bottoms.max()!
      let difference = lowest - highest
      let span = difference != 0 ? difference : 1
      func squeeze(_ x: Double, _ y: Double) -> Double { x * (1 + taper * (0.5 - (y - highest) / span)) }
      for k in 0...dense {
        topsX[k] = squeeze(xs[k], tops[k])
        bottomsX[k] = squeeze(xs[k], bottoms[k])
      }
    }

    var outline: Ring = []
    outline.reserveCapacity(2 * (dense + 1))
    for k in 0...dense { outline.append(FacePoint(topsX[k], tops[k])) }
    for k in stride(from: dense, through: 0, by: -1) { outline.append(FacePoint(bottomsX[k], bottoms[k])) }
    let ring = resample(outline, start: dense / 2, count: ringPoints)

    let sideSign: Double = side == .left ? -1 : 1
    let angle = (sideSign * p.tilt * Double.pi) / 180
    let c = cos(angle)
    let s = sin(angle)
    let cx = faceCentre.x + sideSign * (layoutSpacing / 2) * faceBox + p.dx * faceBox
    let cy = layoutLine * faceBox + p.dy * faceBox
    return ring.map { q in FacePoint(round2(cx + q.x * c - q.y * s), round2(cy + q.x * s + q.y * c)) }
  }

  static func resample(_ outline: Ring, start: Int, count: Int) -> Ring {
    let n = outline.count
    var cumulative = [Double](repeating: 0, count: n + 1)
    for i in 0..<n {
      let a = outline[(start + i) % n]
      let b = outline[(start + i + 1) % n]
      cumulative[i + 1] = cumulative[i] + hypot(b.x - a.x, b.y - a.y)
    }
    let total = cumulative[n]
    var out: Ring = []
    out.reserveCapacity(count)
    var seg = 0
    for i in 0..<count {
      let target = (Double(i) * total) / Double(count)
      while seg < n - 1 && cumulative[seg + 1] < target { seg += 1 }
      let a = outline[(start + seg) % n]
      let b = outline[(start + seg + 1) % n]
      let span = cumulative[seg + 1] - cumulative[seg]
      let t = span > 0 ? (target - cumulative[seg]) / span : 0
      out.append(FacePoint(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t))
    }
    return out
  }

  static func round2(_ n: Double) -> Double { (n * 100 + 0.5).rounded(.down) / 100 }

  public static func rings(_ style: EyeStyle, _ expression: Expression) -> [Ring] {
    table[style]![expression]!
  }

  private static let table: [EyeStyle: [Expression: [Ring]]] = Dictionary(uniqueKeysWithValues: EyeStyle.allCases.map { style in
    (style, Dictionary(uniqueKeysWithValues: Expression.allCases.map { expression in
      (expression, [eyeRing(expressionParams(style, expression, .left), .left), eyeRing(expressionParams(style, expression, .right), .right)])
    }))
  })
}
