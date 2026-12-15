// Adapted from milind-soni/OpenMausBot src/components/mascot-motion.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import Foundation

public enum EngineState: String, CaseIterable, Sendable {
  case idle, thinking, writing, working, loading, listening, happy, sad
  case poweringDown = "powering-down"
  case sleeping, humming
}

public struct BodyMotion: Sendable {
  var bob: (amplitude: Double, period: Double)?
  var sway: (degrees: Double, period: Double)?
  var pulse: (fraction: Double, period: Double)?
  var tilt: Double?
  var squash: Double?
  var settle: Double?
  var burst: (period: Double, duty: Double)?
}

public enum Motion {
  public static let fullFrameMs = 1000.0 / 60
  public static let frameSlackMs = 4.0
  static let frameTiersMs = [1000.0 / 20, 1000.0 / 30, fullFrameMs]
  public static let smallFace = 64.0
  static let smoothStep = 0.5
  static let visible = 0.2
  static let settleMs = 1400.0
  static let criticalSpringPeak = 1 / M_E
  public static let viewSpan = Eyes.faceBox + 30
  static let bodyRadius = Eyes.faceBox / 2
  static let tau = Double.pi * 2
  static let degree = Double.pi / 180

  public static func motion(_ state: EngineState) -> BodyMotion {
    switch state {
    case .sleeping: BodyMotion(pulse: (0.024, 5000))
    case .idle: BodyMotion(sway: (1.6, 7400), pulse: (0.015, 5000))
    case .listening: BodyMotion(pulse: (0.01, 2600), settle: 1.05)
    case .thinking: BodyMotion(sway: (4, 3400), pulse: (0.01, 3400))
    case .working: BodyMotion(bob: (2.4, 760), squash: 0.12, burst: (2600, 0.55))
    case .happy: BodyMotion(pulse: (0.012, 2000))
    case .sad: BodyMotion(pulse: (0.014, 6000), tilt: 3, settle: 0.97)
    case .loading: BodyMotion()
    case .writing: BodyMotion(bob: (1.4, 1300))
    case .humming: BodyMotion(pulse: (0.016, 2800))
    case .poweringDown: BodyMotion(tilt: 4, settle: 0.94)
    }
  }

  static func burstGate(_ burst: (period: Double, duty: Double)?, _ elapsed: Double) -> Double {
    guard let burst else { return 1 }
    let on = burst.period * burst.duty
    let at = elapsed.truncatingRemainder(dividingBy: burst.period)
    let ramp = min(160, on / 2)
    if at >= on { return 0 }
    return min(1, at / ramp, (on - at) / ramp)
  }

  static func easeInOut(_ t: Double) -> Double { t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t) }

  public static func bodyTransform(_ motion: BodyMotion, elapsed: Double, strength: Double) -> Affine {
    if strength <= 0 { return .identity }
    let centre = Eyes.faceBox / 2
    let ground = Eyes.faceBox
    func wave(_ period: Double, _ phase: Double = 0) -> Double { sin((elapsed / period) * Double.pi * 2 + phase) }

    var dy = 0.0
    var rotation = motion.tilt.map { $0 * strength } ?? 0
    var scale = 1.0
    var sx = 1.0
    var sy = 1.0

    if let bob = motion.bob {
      let p = wave(bob.period) * burstGate(motion.burst, elapsed)
      dy -= bob.amplitude * strength * p
      if let squash = motion.squash {
        let amount = squash * strength * max(0, -p)
        sy = 1 - amount * 0.5
        sx = 1 + amount * 0.5
      }
    }
    if let sway = motion.sway { rotation += sway.degrees * strength * wave(sway.period) }
    if let pulse = motion.pulse { scale *= 1 + pulse.fraction * strength * wave(pulse.period) }
    if let settle = motion.settle {
      let t = min(max(elapsed / settleMs, 0), 1)
      scale *= 1 + (settle - 1) * easeInOut(t) * strength
    }

    var m = Affine.identity
    if dy != 0 { m = m * .translate(0, dy) }
    if rotation != 0 { m = m * .rotate(rotation, about: centre, centre) }
    if scale != 1 { m = m * .translate(centre, centre) * .scale(scale) * .translate(-centre, -centre) }
    if sx != 1 || sy != 1 { m = m * .translate(centre, ground) * .scale(sx, sy) * .translate(-centre, -ground) }
    return m
  }

  static func frameInterval(pointsPerMs: Double) -> Double {
    guard pointsPerMs > 0 else { return .infinity }
    for ms in frameTiersMs where pointsPerMs * ms <= smoothStep { return ms }
    return fullFrameMs
  }

  static func loopSpeed(_ amplitude: Double, _ period: Double, _ px: Double) -> Double {
    amplitude * px >= visible ? (tau * amplitude * px) / period : 0
  }

  static func bodyPointsPerMs(_ motion: BodyMotion, strength: Double, _ px: Double) -> Double {
    if strength <= 0 { return 0 }
    var speed = 0.0
    if let bob = motion.bob {
      speed += loopSpeed(bob.amplitude * strength, bob.period, px)
      if let squash = motion.squash { speed += loopSpeed(squash * strength * 0.5 * Eyes.faceBox, bob.period, px) }
    }
    if let sway = motion.sway { speed += loopSpeed(sway.degrees * strength * degree * bodyRadius, sway.period, px) }
    if let pulse = motion.pulse { speed += loopSpeed(pulse.fraction * strength * bodyRadius, pulse.period, px) }
    return speed
  }

  static func bodyTransient(_ motion: BodyMotion, _ elapsed: Double) -> Bool {
    motion.settle != nil && elapsed < settleMs
  }

  public static func nextFrameAt(_ now: Double, interval: Double) -> Double {
    if interval == .infinity { return .infinity }
    return (((now + frameSlackMs) / interval).rounded(.down) + 1) * interval
  }

  public static func frameFloorMs(size: Double) -> Double {
    size <= smallFace ? frameTiersMs[0] : fullFrameMs
  }

  public struct CadenceInput {
    var motion: BodyMotion
    var stateElapsedMs: Double
    var strength: Double
    var size: Double
    var faceUnitsPerMs: Double
    var blinkingOrSpinning: Bool
  }

  public static func nextFaceFrame(_ now: Double, _ input: CadenceInput) -> Double {
    max(smoothFrameAt(now, input), nextFrameAt(now, interval: frameFloorMs(size: input.size)))
  }

  static func smoothFrameAt(_ now: Double, _ input: CadenceInput) -> Double {
    let full = nextFrameAt(now, interval: fullFrameMs)
    if input.blinkingOrSpinning { return full }
    if input.strength > 0 && bodyTransient(input.motion, input.stateElapsedMs) { return full }
    let px = input.size / viewSpan
    return nextFrameAt(now, interval: frameInterval(pointsPerMs: bodyPointsPerMs(input.motion, strength: input.strength, px) + input.faceUnitsPerMs * px))
  }

  public static func morphUnitsPerMs(velocity: Double, morph: Double, stiffness: Double, travel: Double) -> Double {
    if morph >= 1 { return 0 }
    return (max(abs(velocity), criticalSpringPeak * stiffness * (1 - morph)) / 1000) * travel
  }

  static func faceTravelUnits(from: (rings: [Ring], gaze: [Double]), to: (rings: [Ring], gaze: [Double])) -> Double {
    var travel = 0.0
    for (eye, ring) in from.rings.enumerated() {
      for (i, point) in ring.enumerated() {
        let target = to.rings[eye][i]
        travel = max(travel, hypot(target.x - point.x, target.y - point.y))
      }
    }
    return travel + hypot(to.gaze[0] - from.gaze[0], to.gaze[1] - from.gaze[1])
  }

  public enum OneOff: String, CaseIterable, Sendable {
    case wiggle, hop, greet
    public var durationMs: Double {
      switch self {
      case .wiggle: 720
      case .hop: 560
      case .greet: 1100
      }
    }
  }

  public static func oneOffTransform(_ kind: OneOff, elapsed: Double, strength: Double) -> Affine? {
    let duration = kind.durationMs
    if strength <= 0 || elapsed < 0 || elapsed >= duration { return nil }
    let t = elapsed / duration
    let centre = Eyes.faceBox / 2
    let ground = Eyes.faceBox
    switch kind {
    case .wiggle:
      let degrees = 7 * strength * sin(t * Double.pi * 6) * (1 - t) * (1 - t)
      return .rotate(degrees, about: centre, ground)
    case .greet:
      let degrees = -9 * strength * exp(-4.2 * t) * cos(t * Double.pi * 3.2)
      return .rotate(degrees, about: centre, ground)
    case .hop:
      var dy = 0.0
      var sx = 1.0
      var sy = 1.0
      if t < 0.18 {
        let k = sin((t / 0.18) * Double.pi)
        sy = 1 - 0.1 * k * strength
        sx = 1 + 0.08 * k * strength
      } else if t < 0.78 {
        let k = (t - 0.18) / 0.6
        dy = -18 * strength * sin(k * Double.pi)
        sy = 1 + 0.06 * strength * sin(k * Double.pi)
        sx = 1 - 0.04 * strength * sin(k * Double.pi)
      } else {
        let k = sin(((t - 0.78) / 0.22) * Double.pi)
        sy = 1 - 0.12 * k * strength
        sx = 1 + 0.1 * k * strength
      }
      var m = Affine.identity
      if dy != 0 { m = m * .translate(0, dy) }
      if sx != 1 || sy != 1 { m = m * .translate(centre, ground) * .scale(sx, sy) * .translate(-centre, -ground) }
      return m
    }
  }
}
