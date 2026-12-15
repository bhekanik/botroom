import Foundation

public struct Affine: Hashable, Sendable {
  public var a: Double, b: Double, c: Double, d: Double, tx: Double, ty: Double

  public static let identity = Affine(a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0)
  static func translate(_ x: Double, _ y: Double) -> Affine { Affine(a: 1, b: 0, c: 0, d: 1, tx: x, ty: y) }
  static func scale(_ s: Double) -> Affine { Affine(a: s, b: 0, c: 0, d: s, tx: 0, ty: 0) }
  static func scale(_ sx: Double, _ sy: Double) -> Affine { Affine(a: sx, b: 0, c: 0, d: sy, tx: 0, ty: 0) }
  static func rotate(_ degrees: Double, about cx: Double, _ cy: Double) -> Affine {
    let angle = (degrees * Double.pi) / 180
    let cos = Foundation.cos(angle)
    let sin = Foundation.sin(angle)
    return translate(cx, cy) * Affine(a: cos, b: sin, c: -sin, d: cos, tx: 0, ty: 0) * translate(-cx, -cy)
  }

  static func * (m: Affine, n: Affine) -> Affine {
    Affine(
      a: m.a * n.a + m.c * n.b,
      b: m.b * n.a + m.d * n.b,
      c: m.a * n.c + m.c * n.d,
      d: m.b * n.c + m.d * n.d,
      tx: m.a * n.tx + m.c * n.ty + m.tx,
      ty: m.b * n.tx + m.d * n.ty + m.ty)
  }

  public func apply(_ p: FacePoint) -> FacePoint {
    FacePoint(a * p.x + c * p.y + tx, b * p.x + d * p.y + ty)
  }
}

public struct EyeGeometry: Sendable {
  public var ring: Ring
  public var z: Double
  public var visible: Bool { z > 2 }
  public var glint: (cx: Double, cy: Double, r: Double) = (0, 0, 0)
}

public struct RestPose: Sendable {
  public var orientation: Orientation
  public var silhouette: [Double]
  public var eyes: [EyeGeometry]
}

public enum FaceFrame {
  public static let viewSpan = Eyes.faceBox + 30
  public static let defaultRoll = -14.0

  private static func clamp(_ v: Double, _ range: ClosedRange<Double>) -> Double {
    max(range.lowerBound, min(range.upperBound, v))
  }

  static func orientationOf(gaze: (right: Double, down: Double)) -> Orientation {
    Orientation(
      yaw: clamp(Sphere.restGaze.yaw + gaze.right, Sphere.gazeYawRange),
      pitch: clamp(Sphere.restGaze.pitch - gaze.down, Sphere.gazePitchRange),
      roll: Sphere.restGaze.roll)
  }

  static func bodyYaw(for yaw: Double, catalog: BodyCatalog) -> Double {
    clamp(yaw, catalog.yaws[0]...catalog.yaws[catalog.yaws.count - 1])
  }

  public static func silhouette(_ body: BodyShape, yaw: Double, catalog: BodyCatalog = .shared) -> [Double] {
    BodyPath.ringAtYaw(catalog.yaws, body.rings, bodyYaw(for: yaw, catalog: catalog))
  }

  public static func restPose(_ body: BodyShape, eyes style: EyeStyle, eyeScale: Double, catalog: BodyCatalog = .shared) -> RestPose {
    let orientation = orientationOf(gaze: (0, 0))
    let eyes = Eyes.rings(style, .rest).map { ring in
      let projected = Sphere.projectRing(ring, orientation, sx: eyeScale, sy: eyeScale)
      return EyeGeometry(ring: projected.ring, z: projected.z)
    }
    return RestPose(orientation: orientation, silhouette: silhouette(body, yaw: orientation.yaw, catalog: catalog), eyes: eyes)
  }

  public static func stillTransforms(_ body: BodyShape, size: Double, roll: Double = defaultRoll) -> (body: Affine, eyes: Affine) {
    let view = Affine.scale(size / viewSpan) * Affine.translate(15, 15)
    let bodyMatrix = roll != 0 ? view * Affine.rotate(roll, about: Eyes.faceBox / 2, Eyes.faceBox / 2) : view
    let a = body.anchor
    let anchor = Affine.translate(a.x, a.y) * Affine.scale(a.scale) * Affine.translate(-Eyes.faceCentre.x, -Eyes.faceCentre.y)
    return (bodyMatrix, bodyMatrix * anchor)
  }
}

public typealias Rand = () -> Double

public struct Mulberry32: Sendable {
  public private(set) var state: UInt32
  public init(seed: UInt32) { state = seed }
  public mutating func next() -> Double {
    state = state &+ 0x6d2b_79f5
    var t = state
    t = (t ^ (t >> 15)) &* (t | 1)
    t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
    return Double(t ^ (t >> 14)) / 4_294_967_296
  }
}

public enum Look: Sendable { case side, up, drift, saccade }

public struct Pose: Sendable {
  public var e: Expression
  public var look: Look?
  public var at: (Double, Double)?
  init(_ e: Expression, look: Look? = nil, at: (Double, Double)? = nil) { (self.e, self.look, self.at) = (e, look, at) }
}

public struct FrameState: Sendable {
  public var current: [Ring]
  public var target: [Ring]
  public var targetExpression: Expression
  public var currentGaze: [Double]
  public var targetGaze: [Double]
  public var expression: Expression
  public var poseIndex = 0
  public var morph = 1.0
  public var velocity = 0.0
  public var travel = 0.0
  public var blinkStart: Double?
  public var spinStart: Double?
  public var spinDuration = 900.0
  public var last = 0.0
  public var morphStart = -Double.infinity
  public var fromExpression: Expression
}

extension FaceFrame {
  public static func pool(_ state: EngineState) -> [Pose] {
    switch state {
    case .sleeping: [Pose(.asleep)]
    case .idle: [Pose(.rest), Pose(.rest, look: .side), Pose(.rest, look: .side)]
    case .listening: [Pose(.plead)]
    case .thinking: [Pose(.up), Pose(.up, look: .drift), Pose(.up, look: .drift)]
    case .working: [Pose(.focus), Pose(.focus, look: .saccade), Pose(.focus, look: .saccade)]
    case .happy: [Pose(.happy)]
    case .sad: [Pose(.sad)]
    case .loading: [Pose(.bored), Pose(.bored, at: (-24, 0))]
    case .writing: [Pose(.down, at: (-10, 0)), Pose(.down, at: (-3, 0)), Pose(.down, at: (4, 0)), Pose(.down, at: (11, 0))]
    case .poweringDown: [Pose(.closed)]
    case .humming: [Pose(.happy)]
    }
  }

  static func inOrder(_ state: EngineState) -> Bool { state == .writing || state == .loading }

  static func poseHold(_ state: EngineState) -> (Double, Double) {
    switch state {
    case .idle: (1400, 3600)
    case .thinking: (900, 1800)
    case .working: (260, 620)
    case .writing: (380, 560)
    case .loading: (1800, 3000)
    default: (2500, 5000)
    }
  }

  public static func blinkCadence(_ state: EngineState) -> (Double, Double)? {
    switch state {
    case .sleeping, .happy, .poweringDown, .humming: nil
    case .idle: (2500, 6000)
    case .listening: (2500, 5000)
    case .thinking: (3000, 6500)
    case .working: (2800, 5500)
    case .writing: (3000, 6000)
    case .loading: (3500, 7000)
    case .sad: (3000, 5000)
    }
  }

  static func blinkLength(_ state: EngineState) -> Double {
    switch state {
    case .sad: 520
    case .loading: 340
    default: 220
    }
  }

  static let damping = 0.62
  static let maxOvershoot = 1.12
  public static let pulseMs = 260.0
  static let glintMinSize = 28.0
  public static let defaultSpring = 9.0

  static func pick(_ range: (Double, Double), _ rand: Rand) -> Double { range.0 + rand() * (range.1 - range.0) }

  public static func createFrame(_ state: EngineState, _ style: EyeStyle, expression: Expression? = nil) -> FrameState {
    let start = expression ?? pool(state)[0].e
    let gaze = Eyes.gaze(start)
    let rings = Eyes.rings(style, start)
    return FrameState(
      current: rings, target: rings, targetExpression: start, currentGaze: [gaze.right, gaze.down],
      targetGaze: [gaze.right, gaze.down], expression: start, fromExpression: start)
  }

  public static func lookTarget(_ pose: Pose, _ rand: Rand) -> (Double, Double) {
    if let at = pose.at { return at }
    guard let look = pose.look else { return (0, 0) }
    let side: Double = rand() < 0.5 ? -1 : 1
    let r = rand
    let travel = Eyes.gazeTravel
    switch look {
    case .up:
      let x = side * (0.2 + r() * 0.5) * travel.x
      return (x, -(0.4 + r() * 0.6) * travel.y)
    case .drift:
      let x = (r() - 0.5) * 10
      return (x, (r() - 0.5) * 6)
    case .saccade:
      let x = (r() - 0.5) * 7
      return (x, (r() - 0.5) * 4)
    case .side:
      let x = side * (0.5 + r() * 0.5) * travel.x
      return (x, (r() - 0.6) * 0.5 * travel.y)
    }
  }

  @discardableResult
  public static func selectExpression(_ e: inout FrameState, _ style: EyeStyle, _ name: Expression, look: (Double, Double), now: Double) -> Bool {
    let authored = Eyes.gaze(name)
    let targetGaze = [authored.right + look.0, authored.down + look.1]
    if name == e.targetExpression && targetGaze == e.targetGaze && e.morph >= 1 { return false }
    let rings = Eyes.rings(style, name)
    let fromRings = displayed(e)
    let fromGaze = displayedGaze(e)
    e.current = fromRings
    e.currentGaze = fromGaze
    e.target = rings
    e.targetExpression = name
    e.targetGaze = targetGaze
    e.travel = Motion.faceTravelUnits(from: (fromRings, fromGaze), to: (rings, targetGaze))
    if name != e.expression {
      e.fromExpression = e.expression
      e.morphStart = now
    }
    e.expression = name
    e.morph = 0
    e.velocity = 0
    e.last = now
    return true
  }

  public static func cyclesPoses(_ state: EngineState) -> Bool { pool(state).count >= 2 }

  public static func poseDelay(_ state: EngineState, poseIndex: Int, _ rand: Rand) -> Double {
    let hold = poseHold(state)
    if inOrder(state) || poseIndex == 0 { return pick(hold, rand) }
    return pick((max(1000, hold.0 * 0.7), min(3000, hold.1 * 0.8)), rand)
  }

  public static func advancePose(_ e: inout FrameState, _ state: EngineState, _ rand: Rand) -> (pose: Pose, look: (Double, Double)) {
    let pool = pool(state)
    let next: Int
    if inOrder(state) { next = (e.poseIndex + 1) % pool.count }
    else if e.poseIndex != 0 { next = 0 }
    else { next = 1 + Int((rand() * Double(pool.count - 1)).rounded(.down)) }
    e.poseIndex = next
    let pose = pool[next]
    return (pose, lookTarget(pose, rand))
  }

  @discardableResult
  public static func step(_ e: inout FrameState, now: Double, spring f: Double = defaultSpring, still: Bool) -> Double {
    let dt = min(max(now - e.last, 0) / 1000, 0.05)
    e.last = now
    if still {
      e.morph = 1
      e.velocity = 0
      e.blinkStart = nil
      e.spinStart = nil
    } else {
      e.velocity += (-2 * damping * f * e.velocity - f * f * (e.morph - 1)) * dt
      e.morph += e.velocity * dt
      let settled = abs(1 - e.morph) * e.travel < 0.05 && abs(e.velocity) * e.travel < 0.5
      if settled || !e.morph.isFinite {
        e.morph = 1
        e.velocity = 0
      }
    }
    var spinTurn = 0.0
    if let start = e.spinStart {
      let tt = (now - start) / e.spinDuration
      if tt >= 1 { e.spinStart = nil } else { spinTurn = 360 * tt }
    }
    return spinTurn
  }

  public static func faceMoving(_ e: FrameState, now: Double) -> Bool {
    e.morph < 1 || now - e.morphStart < pulseMs || e.blinkStart != nil || e.spinStart != nil
  }

  public static func orientationOf(_ e: FrameState, aim: (x: Double, y: Double) = (0, 0), spinTurn: Double = 0) -> Orientation {
    let g = displayedGaze(e)
    let right = g[0] + clamp(aim.x, -1...1) * Eyes.gazeTravel.x
    let down = g[1] + clamp(aim.y, -1...1) * Eyes.gazeTravel.y
    var o = orientationOf(gaze: (right, down))
    o.yaw += spinTurn
    return o
  }

  public static func eyesAt(_ e: inout FrameState, now: Double, _ orientation: Orientation, state: EngineState, eyeScale: Double, reduced: Bool, size: Double) -> (eyes: [EyeGeometry], glint: Double) {
    let blink = blinkScale(&e, state, now: now)
    let t = (now - e.morphStart) / pulseMs
    let pulse = t >= 0 && t < 1 && !reduced ? sin(Double.pi * t) * 0.14 : 0
    let sx = eyeScale * (1 - pulse * 0.35)
    let sy = eyeScale * blink * (1 + pulse)
    let m = clamp(e.morph, 0...1)
    let glint = size < glintMinSize
      ? 0
      : ((e.expression == .plead ? m : 0) + (e.fromExpression == .plead ? 1 - m : 0)) * clamp(blink * 1.5 - 0.5, 0...1)
    let eyes = displayed(e).map { ring -> EyeGeometry in
      let projected = Sphere.projectRing(ring, orientation, sx: sx, sy: sy)
      var minX = Double.infinity, minY = Double.infinity, maxX = -Double.infinity, maxY = -Double.infinity
      for p in projected.ring {
        if p.x < minX { minX = p.x }
        if p.x > maxX { maxX = p.x }
        if p.y < minY { minY = p.y }
        if p.y > maxY { maxY = p.y }
      }
      let w = maxX - minX
      return EyeGeometry(ring: projected.ring, z: projected.z, glint: (minX + w * 0.34, minY + (maxY - minY) * 0.28, w * 0.17))
    }
    return (eyes, glint)
  }

  public static func blinkScale(_ e: inout FrameState, _ state: EngineState, now: Double) -> Double {
    guard let start = e.blinkStart else { return 1 }
    let t = (now - start) / blinkLength(state)
    if t >= 1 {
      e.blinkStart = nil
      return 1
    }
    return max(t < 0.42 ? 1 - t / 0.42 : (t - 0.42) / 0.58, 0.04)
  }

  public static func displayed(_ e: FrameState) -> [Ring] {
    let m = clamp(e.morph, 0...maxOvershoot)
    if m == 1 { return e.target }
    return e.current.indices.map { eye in
      let from = e.current[eye]
      let to = e.target[eye]
      return from.indices.map { i in FacePoint(from[i].x + (to[i].x - from[i].x) * m, from[i].y + (to[i].y - from[i].y) * m) }
    }
  }

  public static func displayedGaze(_ e: FrameState) -> [Double] {
    let m = clamp(e.morph, 0...maxOvershoot)
    return e.currentGaze.indices.map { i in e.currentGaze[i] + (e.targetGaze[i] - e.currentGaze[i]) * m }
  }

  public static func anchor(_ body: BodyShape) -> Affine {
    let a = body.anchor
    return Affine.translate(a.x, a.y) * Affine.scale(a.scale) * Affine.translate(-Eyes.faceCentre.x, -Eyes.faceCentre.y)
  }
}
