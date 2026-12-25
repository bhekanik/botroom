import Foundation
import Testing
@testable import BotroomCore

@Suite struct ConversationStarterTests {

  @MainActor @Test func aStarterChangesOnlyTheDraftAndSurvivesReopening() {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let composer = fixture.make()
    composer.draft = "Old draft"
    composer.useStarter(ConversationStarter.generic[1])
    #expect(composer.draft == "Create a specialist bot to help you with ")
    #expect(composer.starterSelection == 1)
    composer.useStarter(ConversationStarter.generic[1])
    #expect(composer.starterSelection == 2)
    composer.flushDraft()
    #expect(fixture.make().draft == composer.draft)
    #expect(composer.outgoing.isEmpty)
    #expect(fixture.ledger.load().isEmpty)
    #expect(fixture.http.requests.isEmpty)
    composer.invalidate()
    composer.useStarter(ConversationStarter.generic[0])
    #expect(composer.draft == "Create a specialist bot to help you with ")
  }

  @Test(arguments: ["missing", "another-bot"])
  func anotherConversationsContextCannotBecomeAStarter(chat: String) async throws {
    let server = StarterServer()
    let result = await ConversationContextClient(http: server).read(address: try BotroomAddress.parse("room.example.com"), cookie: "fixture", botId: "b", chatId: chat)
    guard case .unavailable = result else { Issue.record("Mismatched context must be refused."); return }
  }

  @Test(arguments: [
    (#""stopNotice":{"id":"e9","text":"I could not confirm this is done."},"#, "c+1", "I could not confirm this is done."),
    (#""stopNotice":{"id":9},"#, "c+1", nil),
    ("", "c+1", nil),
    (#""stopNotice":{"id":"e9","text":"Other"},"#, nil, nil),
  ] as [(String, String?, String?)])
  func aStopNoticeBelongsToItsConversation(field: String, chat: String?, expected: String?) async throws {
    let server = ScriptedCommands()
    server.replies["GET /api/v1/workspace"] = [ScriptedCommands.ok(200, #"{"data":{\#(field)"bots":[{"id":"b","name":"Trip planner"}],"chats":[{"id":"c+1","botId":"b","title":"Trip"}],"viewer":{"owner":true}},"meta":{"requestId":"stop-notice","contractVersion":"1"}}"#)]
    let result = await ConversationContextClient(http: server).read(address: try BotroomAddress.parse("room.example.com"), cookie: "fixture", botId: "b", chatId: chat)
    guard case .context(let context) = result else { Issue.record("A readable workspace gives a context."); return }
    #expect(context.stopNotice?.text == expected)
  }

  @Test func theContextSaysWhichRunCanBeRetried() async throws {
    let server = ScriptedCommands()
    server.replies["GET /api/v1/workspace"] = [ScriptedCommands.ok(200, #"{"data":{"bots":[{"id":"b","name":"Trip planner"}],"chats":[{"id":"c","botId":"b","title":"Trip","retry":{"runId":"run-1","canRetry":true,"failedModels":[],"startedWork":true}}],"viewer":{"owner":true}},"meta":{"requestId":"retry","contractVersion":"1"}}"#)]
    let result = await ConversationContextClient(http: server).read(address: try BotroomAddress.parse("room.example.com"), cookie: "fixture", botId: "b", chatId: "c")
    guard case .context(let context) = result else { Issue.record("A readable workspace gives a context."); return }
    #expect(context.retry == RunRetry(runId: "run-1", canRetry: true, startedWork: true))
  }

  @Test func onlyAnAuthenticatedBotroomRefusalEndsTheSession() async throws {
    let server = ScriptedCommands()
    let address = try BotroomAddress.parse("room.example.com")
    server.replies["GET /api/v1/workspace"] = [
      ScriptedCommands.ok(401, "<html>Sign in to Wi-Fi</html>"),
      ScriptedCommands.error(401, "auth_required"),
      ScriptedCommands.error(404, "not_found"),
    ]
    let client = ConversationContextClient(http: server)
    guard case .unavailable = await client.read(address: address, cookie: "fixture", botId: "b", chatId: nil) else {
      Issue.record("A captive portal cannot end the account session."); return
    }
    guard case .signedOut = await client.read(address: address, cookie: "fixture", botId: "b", chatId: nil) else {
      Issue.record("The expired Botroom session must be reported."); return
    }
    guard case .unavailable = await client.read(address: address, cookie: "fixture", botId: "b", chatId: nil) else {
      Issue.record("A missing conversation keeps generic choices available."); return
    }
  }

  @MainActor @Test(arguments: [200, 401])
  func aHeldReadCannotOutliveTheAccount(status: Int) async throws {
    let server = StarterServer(held: true)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let account = StarterAccount()
    let profile = ConnectionProfile(address: try BotroomAddress.parse("room.example.com"), account: Account(id: "starters", name: "Starter test", email: "fixture@example.com"))
    let room = RoomStore(profile: profile, cookie: "fixture", client: RosterClient(http: server), cache: RosterCache(base: directory),
                         isCurrent: { account.current }, onSignedOut: { account.signedOut = true })
    await room.read()
    let read = Task { await room.readConversationContext(botId: "b") }
    for _ in 0..<100 {
      if await server.waiting { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(await server.waiting)
    room.endSession()
    account.current = false
    await server.finish(status: status)
    #expect(await read.value == nil)
    #expect(!account.signedOut)
  }
}

@MainActor private final class StarterAccount { var current = true; var signedOut = false }

private actor StarterServer: HTTPClient {
  var requests: [URLRequest] = []
  var waiting: Bool { continuation != nil }
  let held: Bool
  private var replacedDesk = false
  private var continuation: CheckedContinuation<HTTPResult, Never>?
  init(held: Bool = false) { self.held = held }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/attention" { return ScriptedTranscripts.missing }
    requests.append(request)
    if request.url?.path == "/api/v1/state" {
      if replacedDesk {
        let text = String(decoding: Self.reply.body, as: UTF8.self).replacingOccurrences(of: "c+1", with: "replacement")
        return HTTPResult(status: 200, headers: [:], body: Data(text.utf8))
      }
      return Self.reply
    }
    if held { return await withCheckedContinuation { continuation = $0 } }
    return Self.reply
  }
  func replaceDesk() { replacedDesk = true }
  func finish(status: Int) {
    continuation?.resume(returning: status == 200 ? Self.reply : HTTPResult(status: status, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in."}}"#.utf8)))
    continuation = nil
  }
  private static var reply: HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"b","name":"Trip planner","instructions":"Compare stays. Then book nothing."}],"chats":[{"id":"c+1","botId":"b","title":"Trip"},{"id":"another-bot","botId":"other","title":"Other"}],"viewer":{"owner":true},"work":[{"id":"stay","title":"Pick a stay","status":"waiting","priority":2},42,{"id":"done","title":"Done","status":"done","priority":9}],"future":true},"meta":{"requestId":"starter-test","contractVersion":"1"}}"#.utf8))
  }
}
