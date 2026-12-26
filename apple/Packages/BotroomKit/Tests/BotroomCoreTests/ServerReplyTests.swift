import Foundation
import Testing
@testable import BotroomCore

struct ServerReplyTests {
  private func body(_ code: String, _ message: String) -> Data {
    Data(#"{"error":{"code":"\#(code)","message":"\#(message)"}}"#.utf8)
  }

  @Test func aServerFaultReadsAsPlainWords() {
    let raw = body("internal", "Recover the operation before sending work again.")
    #expect(
      ServerReply.v1(status: 500, body: raw)
        == .botroomError(status: 500, code: "internal", message: "Something went wrong on the Botroom server. Try again.")
    )
  }

  @Test func aRefusalKeepsTheServersReason() {
    #expect(
      ServerReply.v1(status: 503, body: body("unavailable", "Voice is off."))
        == .botroomError(status: 503, code: "unavailable", message: "Voice is off.")
    )
  }
}
