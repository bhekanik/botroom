import Foundation
import Testing
@testable import BotroomFaces

private func fixture<T: Decodable>(_ name: String, as: T.Type) throws -> T {
  let url = try #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
  return try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
}

private struct EyesFile: Decodable {
  struct Entry: Decodable { let expression: String; let gaze: [Double]; let rings: [String: [[Double]]] }
  let expressions: [Entry]
}

private struct MotionFile: Decodable {
  struct Cadence: Decodable { let state: String; let sizePx: Double; let floor: Double; let still: Double?; let morphing: Double?; let blinking: Double? }
  let cadence: [Cadence]
}

private struct FramesFile: Decodable {
  struct Trace: Decodable {
    struct Step: Decodable { let frame: Int; let state: String }
    struct Tick: Decodable { let frame: Int; let engineState: String; let expression: String; let bodyYaw: Double; let body: [Double]; let eyes: [[Double]]; let glint: Double }
    let name: String; let id: String; let body: BodyID; let color: ColorID; let eyes: EyeStyle; let eyeScale: Double; let reduced: Bool
    let initial: String; let script: [Step]; let ticks: [Tick]
  }
  struct Silhouette: Decodable { let id: BodyID; let yaws: [Double]; let rings: [[Double]] }
  let size: Double
  let traces: [Trace]
  let silhouettes: [Silhouette]
}

private let tolerance = 0.5

private func affine(_ m: [Double]) -> Affine { Affine(a: m[0], b: m[1], c: m[2], d: m[3], tx: m[4], ty: m[5]) }

private func matrixError(_ a: Affine, _ b: Affine) -> Double {
  let box = Eyes.faceBox
  return [FacePoint(0, 0), FacePoint(box, 0), FacePoint(0, box), FacePoint(box, box)].map { p in
    let (u, v) = (a.apply(p), b.apply(p))
    return hypot(u.x - v.x, u.y - v.y)
  }.max()!
}

private func maxError(_ swift: [Double], _ web: [Double]) -> Double {
  guard swift.count == web.count else { return .infinity }
  return zip(swift, web).map { abs($0 - $1) }.max() ?? 0
}

@Suite struct MotionParityTests {
  @Test func everyExpressionMatchesTheWeb() throws {
    let file = try fixture("eyes", as: EyesFile.self)
    #expect(file.expressions.map(\.expression) == Expression.allCases.map(\.rawValue))
    for entry in file.expressions {
      let expression = try #require(Expression(rawValue: entry.expression))
      let gaze = Eyes.gaze(expression)
      #expect([gaze.right, gaze.down] == entry.gaze, "\(expression) gaze")
      for style in EyeStyle.allCases {
        let rings = Eyes.rings(style, expression).map { $0.flatMap { [$0.x, $0.y] } }
        let web = try #require(entry.rings[style.rawValue])
        let error = zip(rings, web).map { maxError($0, $1) }.max()!
        #expect(error <= 1e-6, "\(style) \(expression) is \(error) face units off the web")
      }
    }
  }

  @Test func frameCadenceMatchesTheWeb() throws {
    let file = try fixture("motion", as: MotionFile.self)
    for row in file.cadence {
      let state = try #require(EngineState(rawValue: row.state))
      #expect(Motion.frameFloorMs(size: row.sizePx) == row.floor)
      func input(_ unitsPerMs: Double, blinking: Bool = false) -> Motion.CadenceInput {
        .init(motion: Motion.motion(state), stateElapsedMs: 1000, strength: 1, size: row.sizePx, faceUnitsPerMs: unitsPerMs, blinkingOrSpinning: blinking)
      }
      let morphing = Motion.morphUnitsPerMs(velocity: 0, morph: 0.3, stiffness: FaceFrame.defaultSpring, travel: 40)
      #expect(Motion.nextFaceFrame(1000, input(0)) == (row.still ?? .infinity), "\(state) at \(row.sizePx) still")
      #expect(Motion.nextFaceFrame(1000, input(morphing)) == (row.morphing ?? .infinity), "\(state) at \(row.sizePx) morphing")
      #expect(Motion.nextFaceFrame(1000, input(0, blinking: true)) == (row.blinking ?? .infinity), "\(state) at \(row.sizePx) blinking")
    }
  }

  @Test func silhouettesMatchTheWebAtEveryYaw() throws {
    let file = try fixture("frames", as: FramesFile.self)
    #expect(file.silhouettes.count == BodyID.allCases.count)
    let catalog = BodyCatalog.shared
    for entry in file.silhouettes {
      for (yaw, web) in zip(entry.yaws, entry.rings) {
        let error = maxError(BodyPath.ringAtYaw(catalog.yaws, catalog[entry.id].rings, yaw), web)
        #expect(error <= 1e-6, "\(entry.id) at \(yaw)° is \(error) face units off")
      }
    }
  }

  @Test func wholeFaceTracesMatchTheWeb() throws {
    let file = try fixture("frames", as: FramesFile.self)
    #expect(Set(file.traces.map(\.body)) == Set(BodyID.allCases))
    #expect(Set(file.traces.map(\.color)) == Set(ColorID.allCases))
    #expect(Set(file.traces.map(\.eyes)) == Set(EyeStyle.allCases))
    #expect(Set(file.traces.map(\.initial)) == Set(ActivityState.allCases.map(\.rawValue)))
    var worstEye = 0.0
    var worstBody = 0.0
    for trace in file.traces {
      let initial = try #require(ActivityState(rawValue: trace.initial))
      let spec = FaceSpec(body: trace.body, color: trace.color, eyes: trace.eyes, eyeScale: trace.eyeScale)
      let engine = FaceEngine(spec: spec, activity: initial, seed: trace.id, reduced: trace.reduced)
      var script = trace.script
      var ticks = trace.ticks[...]
      for k in 0...trace.ticks.last!.frame {
        let now = Double(k) * 1000 / 60
        while let step = script.first, step.frame == k {
          engine.setActivity(try #require(ActivityState(rawValue: step.state)), now: now)
          script.removeFirst()
        }
        let drawing = engine.render(now: now, size: file.size)
        guard let tick = ticks.first, tick.frame == k else { continue }
        ticks.removeFirst()
        let at = "\(trace.name) at frame \(k)"
        #expect(engine.engineState.rawValue == tick.engineState, "\(at): engine state")
        #expect(engine.frame.expression.rawValue == tick.expression, "\(at): expression")
        #expect(abs(drawing.bodyYaw - tick.bodyYaw) <= 1e-3, "\(at): body yaw \(drawing.bodyYaw) against \(tick.bodyYaw)")
        #expect(abs(drawing.glint - tick.glint) <= 0.01, "\(at): glint \(drawing.glint) against \(tick.glint)")
        let bodyError = matrixError(drawing.body, affine(tick.body))
        worstBody = max(worstBody, bodyError)
        #expect(bodyError <= tolerance, "\(at): body is \(bodyError) pt off")
        let eyes = drawing.eyes.map { eye in eye.visible ? eye.ring.flatMap { p in let q = drawing.eyesMatrix.apply(p); return [q.x, q.y] } : [] }
        let eyeError = zip(eyes, tick.eyes).map { maxError($0, $1) }.max()!
        worstEye = max(worstEye, eyeError)
        #expect(eyeError <= tolerance, "\(at): eyes are \(eyeError) pt off")
      }
    }
    print("BotroomFaces parity: \(file.traces.count) traces; worst eye error \(worstEye) pt, worst body error \(worstBody) pt at \(file.size) pt")
  }
}
