import Foundation

public struct FaceDrawing: Sendable {
  public var silhouette: [Double]
  public var eyes: [EyeGeometry]
  public var glint: Double
  public var body: Affine
  public var eyesMatrix: Affine
  public var bodyYaw: Double
}

public final class FaceEngine {
  public let spec: FaceSpec
  public private(set) var frame: FrameState
  public private(set) var activity: ActivityState
  public private(set) var engineState: EngineState
  public var reduced: Bool {
    didSet { if reduced != oldValue { schedule(at: lastNow) } }
  }
  private var celebrateUntil: Double?
  private var stateStart = 0.0
  private var nextPose = Double.infinity
  private var nextBlink = Double.infinity
  private var oneOff: (kind: Motion.OneOff, start: Double)?
  private var random: Mulberry32
  private var lastNow = 0.0
  private var lastDrawing: FaceDrawing?
  public var autoPoses = true {
    didSet { if autoPoses != oldValue { schedule(at: lastNow) } }
  }
  public var voice: VoicePose? {
    didSet { if voice != oldValue { syncEngineState(lastNow, expression: true) } }
  }

  public init(spec: FaceSpec, activity: ActivityState, seed: String, reduced: Bool = false, now: Double = 0) {
    self.spec = spec
    self.activity = activity
    self.reduced = reduced
    random = Mulberry32(seed: FaceSeed.fnv1a(seed))
    lastNow = now
    if activity == .done { celebrateUntil = now + ActivityState.doneMs }
    let shown: ActivityState = activity == .done ? .done : activity
    engineState = shown.pose.engine
    frame = FaceFrame.createFrame(engineState, spec.eyes)
    frame.last = now
    var first = FaceFrame.pool(engineState)[0]
    first.look = nil
    FaceFrame.selectExpression(&frame, spec.eyes, first.e, look: FaceFrame.lookTarget(first, rand), now: now)
    schedule(at: now)
  }

  private init(copying source: FaceEngine) {
    spec = source.spec
    frame = source.frame
    activity = source.activity
    engineState = source.engineState
    reduced = source.reduced
    celebrateUntil = source.celebrateUntil
    stateStart = source.stateStart
    nextPose = source.nextPose
    nextBlink = source.nextBlink
    oneOff = source.oneOff
    random = source.random
    lastNow = source.lastNow
    lastDrawing = source.lastDrawing
    autoPoses = source.autoPoses
    voice = source.voice
  }

  private func rand() -> Double { random.next() }

  public var shown: ActivityState {
    if celebrateUntil != nil { return .done }
    return activity == .done ? .idle : activity
  }

  public func setActivity(_ state: ActivityState, now: Double, arrivals: Bool = true) {
    advance(to: now)
    let before = activity
    activity = state
    if state == .done { celebrateUntil = now + ActivityState.doneMs }
    else if state != .idle { celebrateUntil = nil }
    if !arrivals { oneOff = nil }
    if before != state && !reduced && arrivals {
      if state == .needsYou { oneOff = (.wiggle, now) }
      else if state == .done { oneOff = (.hop, now) }
    }
    syncEngineState(now)
  }

  public func suspend() { oneOff = nil; frame.spinStart = nil }

  public func endCelebration(now: Double) {
    celebrateUntil = nil
    syncEngineState(now)
  }

  public func play(_ kind: Motion.OneOff, now: Double) {
    if !reduced { oneOff = (kind, now) }
  }

  public func spin(start: Double, durationMs: Double) {
    guard !reduced else { return }
    frame.spinDuration = durationMs
    frame.spinStart = start
  }

  public var spinStart: Double? { frame.spinStart }

  public func setExpression(_ expression: Expression, now: Double) {
    FaceFrame.selectExpression(&frame, spec.eyes, expression, look: (0, 0), now: now)
  }

  private func syncEngineState(_ now: Double, expression: Bool = false) {
    let pose = shown.pose(voice: voice)
    let next = pose.engine
    guard next != engineState || expression else { return }
    let changed = next != engineState
    engineState = next
    frame.poseIndex = 0
    if changed || voice == nil {
      var first = FaceFrame.pool(next)[0]
      first.look = nil
      FaceFrame.selectExpression(&frame, spec.eyes, first.e, look: FaceFrame.lookTarget(first, rand), now: now)
    }
    if let voice, shown.pose(voice: voice) == voice.pose { FaceFrame.selectExpression(&frame, spec.eyes, voice.pose.expression, look: (0, 0), now: now) }
    schedule(at: now)
  }

  private func schedule(at now: Double) {
    stateStart = now
    nextPose = autoPoses && !reduced && FaceFrame.cyclesPoses(engineState) ? now + FaceFrame.poseDelay(engineState, poseIndex: 0, rand) : .infinity
    if !reduced, let cadence = FaceFrame.blinkCadence(engineState) {
      nextBlink = now + FaceFrame.pick(cadence, rand)
    } else {
      nextBlink = .infinity
    }
  }

  private func advance(to now: Double) {
    while true {
      let overlay = celebrateUntil ?? .infinity
      let due = min(overlay, nextPose, nextBlink)
      if due > now { return }
      if overlay == due {
        celebrateUntil = nil
        syncEngineState(due)
      } else if nextPose == due {
        let next = FaceFrame.advancePose(&frame, engineState, rand)
        FaceFrame.selectExpression(&frame, spec.eyes, next.pose.e, look: next.look, now: due)
        nextPose = due + FaceFrame.poseDelay(engineState, poseIndex: frame.poseIndex, rand)
      } else {
        frame.blinkStart = due
        nextBlink = due + FaceFrame.pick(FaceFrame.blinkCadence(engineState)!, rand)
      }
    }
  }

  public func render(now requested: Double, size: Double, pose: PerformancePose? = nil, gaze: (x: Double, y: Double)? = nil, paused: Bool = false, reducedMotion: Bool? = nil, catalog: BodyCatalog = .shared) -> FaceDrawing {
    if let reducedMotion { reduced = reducedMotion }
    if paused, let lastDrawing { return lastDrawing }
    let now = max(requested, lastNow)
    lastNow = now
    advance(to: now)
    if reduced { oneOff = nil }
    let spinTurn = FaceFrame.step(&frame, now: now, still: reduced)
    let orientation = FaceFrame.orientationOf(frame, aim: pose.map { ($0.aim.x, $0.aim.y) } ?? gaze ?? (0, 0), spinTurn: spinTurn)
    let (eyes, glint) = FaceFrame.eyesAt(&frame, now: now, orientation, state: engineState, eyeScale: spec.eyeScale, reduced: reduced, size: size)

    var motion = Affine.identity
    if let oneOff {
      let elapsed = now - oneOff.start
      if let m = Motion.oneOffTransform(oneOff.kind, elapsed: elapsed, strength: reduced ? 0 : 1) { motion = m }
      if elapsed >= oneOff.kind.durationMs { self.oneOff = nil }
    }
    let centre = Eyes.faceBox / 2
    motion = motion * .rotate(FaceFrame.defaultRoll, about: centre, centre)
    if let pose, !reduced {
      if pose.roll != 0 { motion = motion * .rotate(pose.roll, about: centre, centre) }
      if pose.scale != 1 { motion = motion * .translate(centre, centre) * .scale(pose.scale) * .translate(-centre, -centre) }
    }
    motion = motion * Motion.bodyTransform(Motion.motion(engineState), elapsed: now - stateStart, strength: reduced ? 0 : 1)
    let body = catalog[spec.body]
    let matrix = Affine.scale(size / Motion.viewSpan) * .translate(15, 15) * motion
    let yaw = FaceFrame.bodyYaw(for: orientation.yaw, catalog: catalog)
    let drawing = FaceDrawing(
      silhouette: BodyPath.ringAtYaw(catalog.yaws, body.rings, yaw),
      eyes: eyes, glint: glint, body: matrix, eyesMatrix: matrix * FaceFrame.anchor(body), bodyYaw: yaw)
    lastDrawing = drawing
    return drawing
  }

  public func nextFrame(after now: Double, size: Double) -> Double {
    let prediction = FaceEngine(copying: self)
    return prediction.predictNextFrame(after: now, size: size)
  }

  private func predictNextFrame(after now: Double, size: Double) -> Double {
    advance(to: now)
    let reducedStrength = reduced ? 0.0 : 1.0
    let moving = Motion.nextFaceFrame(now, Motion.CadenceInput(
      motion: Motion.motion(engineState), stateElapsedMs: now - stateStart, strength: reducedStrength, size: size,
      faceUnitsPerMs: Motion.morphUnitsPerMs(velocity: frame.velocity, morph: frame.morph, stiffness: FaceFrame.defaultSpring, travel: frame.travel),
      blinkingOrSpinning: frame.blinkStart != nil || frame.spinStart != nil || oneOff != nil))
    return min(moving, nextPose, nextBlink, celebrateUntil ?? .infinity)
  }
}
