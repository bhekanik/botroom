import BotroomContract
import Foundation
import Testing

@Suite struct ToleranceTests {

  static func fixture(_ name: String) throws -> String {
    try String(contentsOf: #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")), encoding: .utf8)
  }

  @Test func readsLiveCapabilities() throws {
    let envelope = try JSONDecoder().decode(Components.Schemas.CapabilitiesEnvelope.self, from: Data(Self.fixture("live-capabilities").utf8))
    #expect(envelope.data.operations.contains("state.read"))
    #expect(envelope.data.clients == nil)
  }

  @Test func toleratesANewOperationAndANewField() throws {
    let text = try Self.fixture("live-capabilities")
      .replacingOccurrences(of: #""state.read","#, with: #""state.read","brand.new","#)
      .replacingOccurrences(of: #""contractVersion":"1","#, with: #""contractVersion":"1","later":{"x":1},"#)
    let envelope = try JSONDecoder().decode(Components.Schemas.CapabilitiesEnvelope.self, from: Data(text.utf8))
    #expect(envelope.data.operations.contains("brand.new"))
  }

}
