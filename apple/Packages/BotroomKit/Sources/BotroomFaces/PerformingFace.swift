import SwiftUI

public struct PerformingFace: View {
  let spec: FaceSpec
  let activity: ActivityState
  let run: String
  let words: String
  let size: CGFloat
  let label: String?

  public init(spec: FaceSpec, activity: ActivityState, run: String, words: String, size: CGFloat = FaceSize.header, label: String? = nil) {
    self.spec = spec
    self.activity = activity
    self.run = run
    self.words = words
    self.size = size
    self.label = label
  }

  public var body: some View {
    Performer(spec: spec, size: size, activity: activity, run: run, words: words)
      .frame(width: size, height: size)
      .accessibilityElement()
      .accessibilityLabel(label.map { Text($0) } ?? Text(""))
      .accessibilityAddTraits(.isImage)
      .accessibilityHidden(label == nil)
  }
}

@MainActor final class PerformanceDriver {
  let engine: FaceEngine
  let run: String
  let arrived: Double
  private(set) var state: ActivityState
  private var beats: [Beat] = []
  private var turns: [Double] = []
  private var covered = 0.0
  private var wordChanges: [Double] = []

  init(spec: FaceSpec, activity: ActivityState, run: String, now: Double) {
    engine = FaceEngine(spec: spec, activity: activity, seed: run, now: now)
    self.run = run
    arrived = now
    state = activity
    engine.autoPoses = !Performance.performs(activity)
  }

  var performing: Bool { Performance.performs(state) && !engine.reduced }

  func setActivity(_ next: ActivityState, now: Double) {
    engine.setActivity(next, now: now)
    state = next
    engine.autoPoses = !Performance.performs(next)
    covered = 0
  }

  func wordsChanged(now: Double) {
    wordChanges.append(now - arrived)
    covered = 0
  }

  func frame(at now: Double) -> PerformanceFrame? {
    guard performing else { return nil }
    let t = now - arrived
    if t + 1000 > covered {
      covered = t + 60_000
      beats = Performance.beats(seed: run, state: state, until: covered)
      turns = Performance.turns(seed: run, until: covered, wordChanges: wordChanges)
    }
    return Performance.frame(state, at: t, beats: beats, turns: turns)
  }

  func render(now: Double, size: Double, paused: Bool = false, reducedMotion: Bool? = nil) -> FaceDrawing {
    if let reducedMotion { engine.reduced = reducedMotion }
    if paused { return engine.render(now: now, size: size, paused: true) }
    guard let performance = frame(at: now) else { return engine.render(now: now, size: size) }
    if performance.expression != engine.frame.targetExpression { engine.setExpression(performance.expression, now: now) }
    if let start = performance.spinStart, engine.spinStart == nil || engine.spinStart! < arrived + start {
      engine.spin(start: arrived + start, durationMs: Performance.turnMs)
    }
    return engine.render(now: now, size: size, pose: performance.pose)
  }

  func nextDue(after now: Double, size: Double) -> Double {
    let engineDue = engine.nextFrame(after: now, size: size)
    guard let performance = frame(at: now) else { return engineDue }
    let interval = performance.moving ? Motion.fullFrameMs : 1000.0 / 20
    return min(engineDue, Motion.nextFrameAt(now, interval: interval))
  }
}

private struct Performer: View {
  let spec: FaceSpec
  let size: CGFloat
  let activity: ActivityState
  let run: String
  let words: String
  @State private var driver: PerformanceDriver
  @State private var revision = 0
  @State private var arrived = false
  @Environment(\.colorScheme) private var colorScheme
  @ReducedMotion private var reduceMotion
  @Environment(\.facesPaused) private var paused
  @Environment(\.scenePhase) private var scenePhase

  init(spec: FaceSpec, size: CGFloat, activity: ActivityState, run: String, words: String) {
    self.spec = spec
    self.size = size
    self.activity = activity
    self.run = run
    self.words = words
    _driver = State(initialValue: PerformanceDriver(spec: spec, activity: activity, run: run, now: FaceClock.now))
  }

  var body: some View {
    let conditions = FaceConditions.shared
    let colors = FaceColors(spec.color, colorScheme)
    let size = Double(self.size)
    let frozen = paused || conditions.frozen || scenePhase != .active
    TimelineView(FaceSchedule(nextDue: { [driver] in driver.nextDue(after: $0, size: size) }, floorMs: conditions.floorMs, frozen: frozen, revision: revision)) { timeline in
      let drawing = driver.render(now: FaceClock.ms(timeline.date), size: size, paused: frozen, reducedMotion: reduceMotion)
      Canvas { context, _ in LiveFace.draw(drawing, colors: colors, in: &context) }
    }
    .scaleEffect(arrived || reduceMotion ? 1 : 0.7)
    .opacity(arrived ? 1 : 0)
    .onAppear {
      driver.engine.reduced = reduceMotion
      withAnimation(.easeOut(duration: reduceMotion ? 0.08 : 0.16)) { arrived = true }
    }
    .onChange(of: frozen) { _, frozen in
      if frozen { driver.engine.suspend() }
      revision &+= 1
    }
    .onChange(of: reduceMotion) { _, reduced in
      driver.engine.reduced = reduced
      revision &+= 1
    }
    .onChange(of: activity) { _, next in
      driver.setActivity(next, now: FaceClock.now)
      revision &+= 1
    }
    .onChange(of: RunKey(spec: spec, run: run)) { _, key in
      driver = PerformanceDriver(spec: key.spec, activity: activity, run: key.run, now: FaceClock.now)
      driver.engine.reduced = reduceMotion
      revision &+= 1
    }
    .onChange(of: words) {
      driver.wordsChanged(now: FaceClock.now)
      revision &+= 1
    }
  }

  private struct RunKey: Equatable { let spec: FaceSpec; let run: String }
}
