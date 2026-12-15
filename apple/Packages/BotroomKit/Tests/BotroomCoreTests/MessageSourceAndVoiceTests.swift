import Foundation
import Testing
@testable import BotroomCore

private actor MessageRouteHTTP: HTTPClient {
  var replies: [HTTPResult]
  var requests: [URLRequest] = []
  init(_ replies: [HTTPResult]) { self.replies = replies }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    guard !replies.isEmpty else { throw .unreachable }
    return replies.removeFirst()
  }
}

@MainActor @Suite struct MessageSourceAndVoiceTests {

  @Test func speechCarriesTheAccountContextAndChatWithoutChoosingAProvider() async throws {
    let http = MessageRouteHTTP([HTTPResult(status: 200, headers: ["Content-Type": "audio/mpeg"], body: Data([1, 2, 3]))])
    let result = try await VoiceClient(http: http).speak("Only these words", address: BotroomAddress.parse("https://botroom.example"), cookie: "saved-cookie", context: "current-account", chatId: "chat/one")
    guard case .audio(let audio) = result else { Issue.record("Expected server audio"); return }
    #expect(audio == Data([1, 2, 3]))
    let request = try #require(await http.requests.first)
    #expect(request.value(forHTTPHeaderField: "X-Botroom-Context") == "current-account")
    #expect(request.value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=saved-cookie")
    let body = try #require(JSONSerialization.jsonObject(with: request.httpBody!) as? [String: String])
    #expect(body == ["text": "Only these words"])
    #expect(URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems == [.init(name: "chat", value: "chat/one")])
  }

  @Test func onlyTheServerCanChooseDeviceFallbackAndAStaleAccountIsRefused() async throws {
    let json = #"{"data":{"browser":true,"reason":null},\#(ScriptedCommands.meta)}"#
    let http = MessageRouteHTTP([
      HTTPResult(status: 200, headers: ["Content-Type": "application/json"], body: Data(json.utf8)),
      HTTPResult(status: 409, headers: [:], body: Data(#"{"error":{"code":"idempotency_conflict","message":"Account session changed."}}"#.utf8)),
    ])
    let client = VoiceClient(http: http)
    let address = try BotroomAddress.parse("https://botroom.example")
    let fallback = try await client.speak("Hello", address: address, cookie: "c", context: "current", chatId: "chat")
    guard case .device(let reason) = fallback else { Issue.record("Expected explicit device fallback"); return }
    #expect(reason == nil)
    do {
      _ = try await client.speak("Hello", address: address, cookie: "c", context: "old", chatId: "chat")
      Issue.record("A stale account must not receive audio or a device fallback")
    } catch ReadAloudFailure.failed(let message) { #expect(message == "Account session changed.") }
  }
}
