import Foundation
import Testing
@testable import BotroomCore

actor NerdServer: HTTPClient {
  private var replies: [HTTPResult]
  private let holdAt: Int?
  private var held: CheckedContinuation<Void, Never>?
  private var arrival: CheckedContinuation<Void, Never>?
  private(set) var requests: [URLRequest] = []
  private(set) var starts: [ContinuousClock.Instant] = []
  private(set) var active = 0
  private(set) var maximumActive = 0

  init(_ replies: [HTTPResult], holdAt: Int? = nil) { self.replies = replies; self.holdAt = holdAt }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/attention" { return ScriptedTranscripts.missing }
    requests.append(request); starts.append(.now); active += 1
    maximumActive = max(maximumActive, active)
    defer { active -= 1 }
    let result = replies.isEmpty ? ScriptedTranscripts.missing : replies.removeFirst()
    if requests.count == holdAt {
      await withCheckedContinuation { held = $0; arrival?.resume(); arrival = nil }
    }
    return result
  }
  func waitForHold() async {
    if held != nil { return }
    await withCheckedContinuation { arrival = $0 }
  }
  func release() { held?.resume(); held = nil }
  static func workspace(_ value: Bool) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[],"chats":[],"groups":[],"viewer":{"owner":true},"viewSettings":{"nerdView":\#(value)}},"meta":{"requestId":"settings","contractVersion":"1"}}"#.utf8))
  }
  static func saved(_ value: Bool) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"nerdView":\#(value)},"meta":{"requestId":"settings","contractVersion":"1"}}"#.utf8))
  }
}

@MainActor @Suite struct ViewSettingsTests {
  let address = try! BotroomAddress.parse("room.example.com")
  func store(_ server: NerdServer, isCurrent: @escaping @MainActor () -> Bool = { true },
             ended: @escaping @MainActor () -> Void = {}) -> ViewSettingsStore {
    ViewSettingsStore(address: address, cookie: "synthetic", http: server, isCurrent: isCurrent, onSignedOut: ended)
  }

  @Test func uncertainAcceptedSaveReadsBackWithoutReplaying() async throws {
    let server = NerdServer([NerdServer.workspace(false), ScriptedTranscripts.missing, NerdServer.workspace(true)])
    let store = store(server)
    await store.refresh()
    #expect(store.canChange)
    await store.set(true)
    #expect(store.confirmed == true && store.error == nil && !store.needsReadback)
    let requests = await server.requests
    try #require(requests.count == 3)
    #expect(requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
    #expect(requests[0].url?.query == "transcript=none")
    #expect(requests[1].value(forHTTPHeaderField: "Origin") == address.originHeader)
    #expect(requests[1].value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=synthetic")
    #expect(String(data: try #require(requests[1].httpBody), encoding: .utf8) == #"{"nerdView":true}"#)
  }

  @Test(arguments: [false, true])
  func aLateResponseCannotChangeOrEndAnotherAccount(unauthorized: Bool) async {
    let server = NerdServer([unauthorized ? FakeServer.authRequired : NerdServer.workspace(true)], holdAt: 1)
    final class AccountFlag { var current = true }
    let account = AccountFlag()
    var ended = false
    let store = store(server, isCurrent: { account.current }, ended: { ended = true })
    let read = Task { await store.refresh() }
    await server.waitForHold(); account.current = false; store.suspend()
    await server.release(); await read.value
    #expect(store.confirmed == nil && !ended)
  }

}
