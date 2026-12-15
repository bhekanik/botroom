import Foundation
import Testing
@testable import BotroomFaces

private func fixture<T: Decodable>(_ name: String, as: T.Type) throws -> T {
  let url = try #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
  return try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
}

private struct RestPoseFile: Decodable {
  struct Body: Decodable { let id: BodyID; let yaw: Double; let ring: [Double]; let start: [Double]; let segments: [[Double]] }
  struct Eyes: Decodable { let body: BodyID; let style: EyeStyle; let eyeScale: Double; let rings: [[Double]]; let z: [Double] }
  let size: Double
  let bodies: [Body]
  let eyes: [Eyes]
}

private struct SeedFile: Decodable {
  struct Entry: Decodable { let id: String; let hash: UInt32; let body: BodyID; let color: ColorID }
  struct RosterEntry: Decodable { let id: String; let body: BodyID; let color: ColorID }
  let ids: [Entry]
  let roster: [RosterEntry]
}

private let tolerance = 0.5

private func maxError(_ swift: [Double], _ web: [Double]) -> Double {
  guard swift.count == web.count else { return .infinity }
  return zip(swift, web).map { abs($0 - $1) }.max() ?? 0
}

private extension Array where Element == FacePoint {
  var flat: [Double] { flatMap { [$0.x, $0.y] } }
}

@Suite struct ParityTests {
  @Test func silhouettesMatchTheWebAt96pt() throws {
    let file = try fixture("rest-pose", as: RestPoseFile.self)
    #expect(file.bodies.count == BodyID.allCases.count)
    var worst = 0.0
    for expected in file.bodies {
      let body = BodyCatalog.shared[expected.id]
      let pose = FaceFrame.restPose(body, eyes: .pill, eyeScale: 1)
      #expect(pose.orientation.yaw == expected.yaw)
      let matrix = FaceFrame.stillTransforms(body, size: file.size).body
      var ring: [FacePoint] = []
      for i in stride(from: 0, to: pose.silhouette.count, by: 2) { ring.append(matrix.apply(FacePoint(pose.silhouette[i], pose.silhouette[i + 1]))) }
      let cubics = StillFace.points(FaceSpec(body: expected.id, color: .sky), size: file.size).silhouette
      let segments = cubics.segments.flatMap { [$0.c1.x, $0.c1.y, $0.c2.x, $0.c2.y, $0.end.x, $0.end.y] }
      let errors = [
        maxError(ring.flat, expected.ring),
        maxError([cubics.start.x, cubics.start.y], expected.start),
        maxError(segments, expected.segments.flatMap { $0 }),
      ]
      let error = errors.max()!
      worst = max(worst, error)
      #expect(error <= tolerance, "\(expected.id) silhouette is \(error) pt off the web")
    }
    print("BotroomFaces parity: worst silhouette error \(worst) pt at \(file.size) pt")
  }

  @Test func eyesMatchTheWebForEveryBodyStyleAndScale() throws {
    let file = try fixture("rest-pose", as: RestPoseFile.self)
    #expect(file.eyes.count == BodyID.allCases.count * EyeStyle.allCases.count * 3)
    var worst = 0.0
    var worstZ = 0.0
    for expected in file.eyes {
      let points = StillFace.points(FaceSpec(body: expected.body, color: .sky, eyes: expected.style, eyeScale: expected.eyeScale), size: file.size)
      let pose = FaceFrame.restPose(BodyCatalog.shared[expected.body], eyes: expected.style, eyeScale: expected.eyeScale)
      #expect(points.eyes.count == 2)
      for (index, eye) in points.eyes.enumerated() {
        #expect(eye.ring.count == Eyes.ringPoints)
        let error = maxError(eye.ring.flat, expected.rings[index])
        worst = max(worst, error)
        worstZ = max(worstZ, abs(pose.eyes[index].z - expected.z[index]))
        #expect(error <= tolerance, "\(expected.body) \(expected.style) ×\(expected.eyeScale) eye \(index) is \(error) pt off the web")
        #expect(eye.visible == (expected.z[index] > 2))
      }
    }
    print("BotroomFaces parity: worst eye error \(worst) pt at \(file.size) pt; worst eye depth error \(worstZ) face units")
  }

  @Test func seedsMatchTheWeb() throws {
    let file = try fixture("seed", as: SeedFile.self)
    #expect(file.ids.count == 50)
    for entry in file.ids {
      #expect(FaceSeed.fnv1a(entry.id) == entry.hash, "hash of \(entry.id.debugDescription)")
      let face = FaceSeed.face(for: entry.id)
      #expect(face.body == entry.body && face.color == entry.color, "face of \(entry.id.debugDescription)")
    }
    let nudged = FaceSeed.faces(for: file.roster.map(\.id))
    #expect(nudged.map(\.face.body) == file.roster.map(\.body))
    #expect(nudged.map(\.face.color) == file.roster.map(\.color))
  }

  @Test func bubbleColorsReachHighContrastForEverySwatch() {
    func linear(_ channel: Double) -> Double {
      channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
    }
    func luminance(_ rgba: FaceRGBA) -> Double {
      0.2126 * linear(rgba.red) + 0.7152 * linear(rgba.green) + 0.0722 * linear(rgba.blue)
    }
    func contrast(_ a: FaceRGBA, _ b: FaceRGBA) -> Double {
      let hi = max(luminance(a), luminance(b))
      let lo = min(luminance(a), luminance(b))
      return (hi + 0.05) / (lo + 0.05)
    }
    func apca(_ text: FaceRGBA, _ bg: FaceRGBA) -> Double {
      func s(_ c: FaceRGBA) -> Double {
        let y = 0.2126729 * pow(c.red, 2.4) + 0.7151522 * pow(c.green, 2.4) + 0.072175 * pow(c.blue, 2.4)
        return y < 0.022 ? y + pow(0.022 - y, 1.414) : y
      }
      let yt = s(text), yb = s(bg)
      if yb > yt {
        let sapc = (pow(yb, 0.56) - pow(yt, 0.57)) * 1.14
        return sapc < 0.1 ? 0 : (sapc - 0.027) * 100
      }
      let sapc = (pow(yb, 0.65) - pow(yt, 0.62)) * 1.14
      return sapc > -0.1 ? 0 : (sapc + 0.027) * 100
    }
    func blend(_ fg: FaceRGBA, _ bg: FaceRGBA, alpha: Double) -> FaceRGBA {
      FaceRGBA(
        red: fg.red * alpha + bg.red * (1 - alpha),
        green: fg.green * alpha + bg.green * (1 - alpha),
        blue: fg.blue * alpha + bg.blue * (1 - alpha),
        alpha: 1
      )
    }
    for theme in [FaceTheme.light, .dark] {
      let canvas = theme == .dark
        ? FaceRGBA(red: 10.0 / 255, green: 10.0 / 255, blue: 10.0 / 255, alpha: 1)
        : FaceRGBA(red: 250.0 / 255, green: 250.0 / 255, blue: 250.0 / 255, alpha: 1)
      for color in ColorID.allCases {
        let bubble = FacePalette.shared.bubble(color, theme: theme)
        #expect(contrast(bubble.background, bubble.foreground) >= 5.4, "\(color) in \(theme) WCAG")
        #expect(abs(apca(bubble.foreground, bubble.background)) >= 75, "\(color) in \(theme) APCA")
        let quoted = blend(bubble.foreground, bubble.background, alpha: 0.9)
        #expect(contrast(bubble.background, quoted) >= 4.5, "\(color) in \(theme) quote WCAG")
        #expect(abs(apca(quoted, bubble.background)) >= 65, "\(color) in \(theme) quote APCA")
        #expect(contrast(bubble.border ?? bubble.background, canvas) >= 3.0, "\(color) in \(theme) boundary")
      }
    }
  }
}
