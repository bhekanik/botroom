import SwiftUI

public enum FaceSize {
  public static let transcript: CGFloat = 20
  public static let header: CGFloat = 28
  public static let row: CGFloat = 32
  public static let status: CGFloat = 40
  public static let roster: CGFloat = 44
  public static let hero: CGFloat = 96
}

extension EnvironmentValues {
  @Entry public var facesPaused = false
  @Entry public var faceArrivalEpoch = 0
}

public struct BotFace: View {
  let spec: FaceSpec
  let size: CGFloat
  let label: String?
  let activity: ActivityState?
  let seed: String
  let forceStill: Bool
  var voice: VoicePose?
  let gaze: CGPoint?

  public init(spec: FaceSpec, size: CGFloat, label: String? = nil) {
    self.spec = spec
    self.size = size
    self.label = label
    self.activity = nil
    self.seed = ""
    self.forceStill = false
    self.gaze = nil
  }

  public init(spec: FaceSpec, size: CGFloat, activity: ActivityState, seed: String, label: String? = nil, forceStill: Bool = false, voice: VoicePose? = nil, gaze: CGPoint? = nil) {
    self.voice = voice
    self.spec = spec
    self.size = size
    self.label = label
    self.activity = activity
    self.seed = seed
    self.forceStill = forceStill
    self.gaze = gaze
  }

  public var body: some View {
    Group {
      if let activity {
        LiveFace(spec: spec, size: size, activity: activity, seed: seed, forceStill: forceStill, voice: voice, gaze: gaze)
          .id(seed)
      } else {
        StillFaceView(spec: spec, size: size)
      }
    }
    .frame(width: size, height: size)
    .accessibilityElement()
    .accessibilityLabel(label.map { Text($0) } ?? Text(""))
    .accessibilityAddTraits(.isImage)
    .accessibilityHidden(label == nil)
  }
}

struct FaceColors {
  let fill: Color
  let edge: Color?
  let eye: Color

  init(_ color: ColorID, _ scheme: ColorScheme) {
    let palette = FacePalette.shared
    let theme: FaceTheme = scheme == .dark ? .dark : .light
    fill = Color(palette.body(color, theme: theme))
    edge = palette.edge(color, theme: theme).map(Color.init)
    eye = Color(palette.eye)
  }
}

private struct StillFaceView: View {
  let spec: FaceSpec
  let size: CGFloat
  @Environment(\.colorScheme) private var colorScheme

  var body: some View {
    let face = StillFace.make(spec, size: Double(size))
    let colors = FaceColors(spec.color, colorScheme)
    let silhouette = Path(face.silhouette)
    let eyes = face.eyes.map(Path.init)
    return Canvas { context, _ in
      context.fill(silhouette, with: .color(colors.fill))
      if let edge = colors.edge { context.stroke(silhouette, with: .color(edge), lineWidth: 1) }
      context.clip(to: silhouette)
      for eye in eyes { context.fill(eye, with: .color(colors.eye)) }
    }
  }
}

struct LiveFace: View {
  let spec: FaceSpec
  let size: CGFloat
  let activity: ActivityState
  let seed: String
  let forceStill: Bool
  let voice: VoicePose?
  var gaze: CGPoint? = nil
  @State private var engine: FaceEngine
  @State private var revision = 0
  @State private var arrivalEpoch = 0
  @Environment(\.faceArrivalEpoch) private var epoch
  @Environment(\.colorScheme) private var colorScheme
  @ReducedMotion private var reduceMotion
  @Environment(\.facesPaused) private var paused
  @Environment(\.scenePhase) private var scenePhase
  private var motionReduced: Bool { reduceMotion || forceStill }

  init(spec: FaceSpec, size: CGFloat, activity: ActivityState, seed: String, forceStill: Bool, voice: VoicePose?, gaze: CGPoint? = nil) {
    self.spec = spec
    self.size = size
    self.activity = activity
    self.seed = seed
    self.forceStill = forceStill
    self.voice = voice
    self.gaze = gaze
    let engine = FaceEngine(spec: spec, activity: activity, seed: seed, reduced: forceStill, now: FaceClock.now)
    engine.voice = voice
    _engine = State(initialValue: engine)
  }

  var body: some View {
    let conditions = FaceConditions.shared
    let colors = FaceColors(spec.color, colorScheme)
    let size = Double(self.size)
    let frozen = paused || conditions.frozen || scenePhase != .active
    TimelineView(FaceSchedule(nextDue: { [engine] in engine.nextFrame(after: $0, size: size) }, floorMs: conditions.floorMs, frozen: frozen, revision: revision)) { timeline in
      let drawing = engine.render(now: FaceClock.ms(timeline.date), size: size, gaze: gaze.map { (Double($0.x), Double($0.y)) }, paused: frozen, reducedMotion: motionReduced)
      Canvas { context, _ in LiveFace.draw(drawing, colors: colors, in: &context) }
    }
    .onChange(of: spec) { _, next in
      engine = FaceEngine(spec: next, activity: activity, seed: seed, reduced: motionReduced, now: FaceClock.now)
      engine.voice = voice
      revision &+= 1
    }
    .onChange(of: voice) { _, next in
      engine.voice = next
      revision &+= 1
    }
    .onAppear { engine.reduced = motionReduced; arrivalEpoch = epoch }
    .onChange(of: frozen) { _, frozen in
      if frozen { engine.suspend() }
      revision &+= 1
    }
    .onChange(of: reduceMotion) { _, reduced in
      engine.reduced = reduced || forceStill
      revision &+= 1
    }
    .onChange(of: ActivityKey(state: activity, epoch: epoch)) { _, key in
      engine.setActivity(key.state, now: FaceClock.now, arrivals: !frozen && arrivalEpoch == key.epoch)
      arrivalEpoch = key.epoch
      if key.state != .done { engine.endCelebration(now: FaceClock.now) }
      revision &+= 1
    }
  }

  private struct ActivityKey: Equatable { let state: ActivityState; let epoch: Int }

  static func draw(_ drawing: FaceDrawing, colors: FaceColors, in context: inout GraphicsContext) {
    let cubics = BodyPath.ringCubics(drawing.silhouette)
    var outline = Path()
    outline.move(to: CGPoint(cubics.start))
    for s in cubics.segments { outline.addCurve(to: CGPoint(s.end), control1: CGPoint(s.c1), control2: CGPoint(s.c2)) }
    outline.closeSubpath()
    let silhouette = outline.applying(CGAffineTransform(drawing.body))
    context.fill(silhouette, with: .color(colors.fill))
    if let edge = colors.edge { context.stroke(silhouette, with: .color(edge), lineWidth: 1) }
    context.clip(to: silhouette)
    let toPoints = CGAffineTransform(drawing.eyesMatrix)
    for eye in drawing.eyes where eye.visible {
      var path = Path()
      path.addLines(eye.ring.map(CGPoint.init))
      path.closeSubpath()
      context.fill(path.applying(toPoints), with: .color(colors.eye))
    }
    guard drawing.glint > 0.001 else { return }
    for eye in drawing.eyes where eye.visible {
      let g = eye.glint
      let spot = Path(ellipseIn: CGRect(x: g.cx - g.r, y: g.cy - g.r, width: 2 * g.r, height: 2 * g.r)).applying(toPoints)
      context.fill(spot, with: .color(.white.opacity(drawing.glint)))
    }
  }
}

extension CGAffineTransform {
  init(_ m: Affine) { self.init(a: m.a, b: m.b, c: m.c, d: m.d, tx: m.tx, ty: m.ty) }
}

extension Color {
  init(_ rgba: FaceRGBA) {
    self.init(.sRGB, red: rgba.red, green: rgba.green, blue: rgba.blue, opacity: rgba.alpha)
  }
}

#Preview("Every body, rest pose") {
  let colors = ColorID.allCases
  LazyVGrid(columns: Array(repeating: GridItem(.fixed(104)), count: 4), spacing: 12) {
    ForEach(Array(BodyID.allCases.enumerated()), id: \.offset) { index, body in
      BotFace(spec: FaceSpec(body: body, color: colors[index % colors.count]), size: FaceSize.hero, label: body.rawValue)
    }
  }
  .padding()
}
