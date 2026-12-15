import Foundation
import Testing
@testable import BotroomFaces

@Suite struct FaceSpecTests {
  private func decode(_ json: String) throws -> FaceSpec {
    try JSONDecoder().decode(FaceSpec.self, from: Data(json.utf8))
  }

  @Test func decodesTheServersShapeAndDefaultsEyeScale() throws {
    let face = try decode(#"{"v":1,"body":"clover","color":"teal","eyes":"slit"}"#)
    #expect(face == FaceSpec(body: .clover, color: .teal, eyes: .slit, eyeScale: 1))
    let encoded = try JSONEncoder().encode(face)
    #expect(try JSONDecoder().decode(FaceSpec.self, from: encoded) == face)
  }

}
