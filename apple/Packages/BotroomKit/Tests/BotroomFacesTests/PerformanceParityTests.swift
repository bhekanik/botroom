import Foundation
import Testing
@testable import BotroomFaces

private struct PerformanceFile: Decodable {
  struct Pose: Decodable { let aim: [Double]; let roll: Double; let scale: Double }
  struct BeatRow: Decodable { let kind: String; let start: Double; let move: Double; let hold: Double; let to: Pose; let expression: String }
  struct Frame: Decodable { let t: Double; let aim: [Double]; let roll: Double; let scale: Double; let expression: String; let spinStart: Double?; let moving: Bool }
  struct State: Decodable { let state: String; let beats: [BeatRow]; let frames: [Frame] }
  struct Spin: Decodable { let t: Double; let spinTurn: Double; let yaw: Double; let bodyYaw: Double; let eyes: [[Double]] }
  let seed: String
  let until: Double
  let wordChanges: [Double]
  let states: [State]
  let spin: [Spin]
}

private func load() throws -> PerformanceFile {
  let url = try #require(Bundle.module.url(forResource: "performance", withExtension: "json", subdirectory: "Fixtures"))
  return try JSONDecoder().decode(PerformanceFile.self, from: Data(contentsOf: url))
}

private func close(_ a: Double, _ b: Double, _ tolerance: Double = 1e-9) -> Bool { abs(a - b) <= tolerance }

@Suite struct PerformanceParityTests {

  @Test func beatsAndFramesMatchTheWeb() throws {
    let file = try load()
    let turns = Performance.turns(seed: file.seed, until: file.until, wordChanges: file.wordChanges)
    for row in file.states {
      let state = try #require(ActivityState(rawValue: row.state))
      let beats = Performance.beats(seed: file.seed, state: state, until: file.until)
      #expect(beats.count == row.beats.count, "\(state) beat count")
      for (swift, web) in zip(beats, row.beats) {
        let at = "\(state) beat at \(web.start)"
        #expect(swift.kind.rawValue == web.kind && swift.expression.rawValue == web.expression, "\(at): kind")
        #expect(close(swift.start, web.start) && close(swift.move, web.move) && close(swift.hold, web.hold), "\(at): timing")
        #expect(close(swift.to.aim.x, web.to.aim[0]) && close(swift.to.aim.y, web.to.aim[1]) && close(swift.to.roll, web.to.roll) && close(swift.to.scale, web.to.scale), "\(at): pose")
        #expect(swift.hold <= 1200)
      }
      for web in row.frames {
        let swift = Performance.frame(state, at: web.t, beats: beats, turns: turns)
        let at = "\(state) at \(web.t) ms"
        #expect(swift.expression.rawValue == web.expression, "\(at): expression")
        #expect(swift.moving == web.moving, "\(at): moving")
        #expect(swift.spinStart.map { s in web.spinStart.map { close(s, $0) } ?? false } ?? (web.spinStart == nil), "\(at): turn")
        #expect(close(swift.pose.aim.x, web.aim[0]) && close(swift.pose.aim.y, web.aim[1]) && close(swift.pose.roll, web.roll) && close(swift.pose.scale, web.scale), "\(at): pose")
      }
      let own = row.frames.filter { $0.expression == state.pose.expression.rawValue }.count
      #expect(Double(own) / Double(row.frames.count) >= 0.5, "\(state) shows its own expression \(own) of \(row.frames.count)")
    }
  }

  @Test func spinMatchesTheWebWithin05pt() throws {
    let file = try load()
    let body = BodyCatalog.shared[.blob]
    var frame = FaceFrame.createFrame(.working, .pill)
    frame.spinStart = 0
    frame.spinDuration = Performance.turnMs
    let matrix = FaceFrame.stillTransforms(body, size: 96).eyes
    var worst = 0.0
    for web in file.spin {
      let spinTurn = FaceFrame.step(&frame, now: web.t, still: false)
      let orientation = FaceFrame.orientationOf(frame, spinTurn: spinTurn)
      let (eyes, _) = FaceFrame.eyesAt(&frame, now: web.t, orientation, state: .working, eyeScale: 1, reduced: false, size: 96)
      #expect(close(spinTurn, web.spinTurn) && close(orientation.yaw, web.yaw), "turn at \(web.t) ms")
      #expect(close(FaceFrame.bodyYaw(for: orientation.yaw, catalog: .shared), web.bodyYaw), "body yaw at \(web.t) ms")
      for (eye, expected) in zip(eyes, web.eyes) {
        let points = eye.visible ? eye.ring.flatMap { p in let q = matrix.apply(p); return [q.x, q.y] } : []
        #expect(points.count == expected.count, "eye visibility at \(web.t) ms")
        let error = zip(points, expected).map { abs($0 - $1) }.max() ?? 0
        worst = max(worst, error)
        #expect(error <= 0.5, "spin eye at \(web.t) ms is \(error) pt off")
      }
    }
    print("BotroomFaces parity: worst spin eye error \(worst) pt at 96 pt")
  }
}
