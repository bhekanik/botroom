import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct MessageInteractionTests {
  let target = MessageReference(entryId: "source", messageIndex: 2)

  private func store(_ fixture: ComposerFixture, retryDelays: [Duration] = [.zero, .zero]) -> MessageInteractionStore {
    MessageInteractionStore(chatId: "chat", address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c",
                            partition: "p", http: fixture.http, storageBase: fixture.base, retryDelays: retryDelays)
  }

  private var readBody: String {
    #"{"data":{"messages":[{"target":{"entryId":"source","messageIndex":2},"revision":4,"reactions":[{"emoji":"❤️","count":1,"mine":true}]}]},\#(ScriptedCommands.meta)}"#
  }

  @Test func lostReactionKeepsExactIdentityAcrossRestartAndNeverReplaysOnRead() async throws {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    let set = "POST /api/v1/chats/chat/reactions"
    fixture.http.replies[read] = [.success(HTTPResult(status: 200, headers: [:], body: Data(readBody.utf8)))]
    let first = store(fixture)
    await first.read([target])
    #expect(first.messages[target]?.revision == 4)
    var cues = 0
    await first.choose(nil, for: target) {
      #expect(first.messages[target]?.reactions == [])
      #expect(first.pending != nil)
      #expect(fixture.http.count(set) == 0)
      cues += 1
    }
    #expect(cues == 1)
    let original = try #require(fixture.http.bodies(set).first)
    let body = try #require(JSONSerialization.jsonObject(with: original) as? [String: Any])
    #expect(body["emoji"] is NSNull)
    #expect(first.pending?.state == .unknown)
    let id = try #require(first.pending?.id)

    let restored = store(fixture)
    #expect(restored.pending?.id == id)
    fixture.http.replies[read] = [ScriptedCommands.ok(200, readBody)]
    await restored.read([target])
    #expect(fixture.http.count(set) == 1)
    await restored.choose("👍", for: target) { cues += 1 }
    #expect(cues == 1)
    #expect(fixture.http.count(set) == 1)
    fixture.http.replies[set] = [ScriptedCommands.ok(200, #"{"data":{"operationId":"\#(id)","acceptedRevision":5,"message":{"target":{"entryId":"source","messageIndex":2},"revision":5,"reactions":[]}},\#(ScriptedCommands.meta)}"#)]
    await restored.retry()
    #expect(fixture.http.bodies(set) == [original, original])
    #expect(restored.messages[target]?.reactions.isEmpty == true)
    #expect(restored.pending == nil)
    #expect(fixture.ledger.entry(id)?.state == .settled)
  }

  @Test func wrongMessageReceiptStaysUncertainAndWrongReadCannotPopulateAnotherMessage() async {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    fixture.http.replies[read] = [ScriptedCommands.ok(200, readBody.replacingOccurrences(of: "source", with: "another"))]
    let value = store(fixture)
    await value.read([target])
    #expect(value.readFailed)
    #expect(value.messages.isEmpty)
    fixture.http.replies[read] = [ScriptedCommands.ok(200, readBody)]
    await value.read([target])
    value.invalidate()
    await value.choose("👍", for: target)
    #expect(fixture.http.count("POST /api/v1/chats/chat/reactions") == 0)
  }

  @Test func replyDraftSurvivesRelaunchAndSubmissionRecoveryKeepsItsTarget() async throws {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let quote = QuotedMessage(target: target, role: "assistant", text: "Stored source text")
    let first = fixture.make()
    first.replyTo = quote
    first.flushDraft()
    #expect(fixture.make().replyTo == quote)
    first.draft = "My own words"
    first.flushDraft()
    let resumed = fixture.make()
    #expect(resumed.draft == "My own words")
    #expect(resumed.replyTo == quote)
    await resumed.send(working: false)
    let entry = try #require(fixture.ledger.load().first)
    #expect(entry.replyPreview == quote)
    let body = try #require(JSONSerialization.jsonObject(with: entry.body) as? [String: Any])
    #expect(body["text"] as? String == "My own words")
    #expect((body["replyTo"] as? [String: Any])?["messageIndex"] as? Int == 2)
    #expect(String(decoding: entry.body, as: UTF8.self).contains("Stored source text") == false)
    resumed.invalidate()
    let afterRelaunch = fixture.make()
    #expect(afterRelaunch.recoverable.first?.replyPreview == quote)
  }

  @Test func discardingAPendingReactionClosesTheLedgerClearsErrorAndRereads() async throws {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    fixture.http.replies[read] = [ScriptedCommands.ok(200, readBody), ScriptedCommands.ok(200, readBody)]
    let value = store(fixture)
    await value.read([target])
    await value.choose("👍", for: target)
    let id = try #require(value.pending?.id)
    #expect(value.error != nil)
    await value.discardPending()
    #expect(value.pending == nil && value.error == nil)
    #expect(fixture.ledger.entry(id)?.state == .settled)
    #expect(fixture.http.count(read) == 2)
  }

  @Test func aRefusedReactionCanBeDismissedButAnUnconfirmedOneCannot() async {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    fixture.http.replies[read] = [ScriptedCommands.ok(200, readBody), ScriptedCommands.ok(200, readBody), ScriptedCommands.ok(200, readBody)]
    fixture.http.replies["POST /api/v1/chats/chat/reactions"] = [ScriptedCommands.error(409, "revision_conflict", "This message changed."), .failure(.unreachable)]
    let value = store(fixture)
    await value.read([target])
    await value.choose("👍", for: target)
    #expect(value.error != nil && value.pending == nil)
    value.dismissError()
    #expect(value.error == nil)
    await value.choose("👍", for: target)
    #expect(value.pending != nil)
    value.dismissError()
    #expect(value.error != nil)
  }

  @Test func discardPendingKeepsPendingAndSetsErrorWhenLedgerWriteFails() async throws {
    let fixture = ComposerFixture()
    defer {
      try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: fixture.base.path)
      try? FileManager.default.removeItem(at: fixture.base)
    }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    fixture.http.replies[read] = [ScriptedCommands.ok(200, readBody)]
    let value = store(fixture)
    await value.read([target])
    await value.choose("👍", for: target)
    let id = try #require(value.pending?.id)
    let partitionDir = fixture.base.appending(path: "p")
    try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: partitionDir.path)
    defer { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: partitionDir.path) }
    await value.discardPending()
    #expect(value.pending?.id == id)
    #expect(value.error == "Could not discard the pending reaction. Try again.")
    #expect(!value.busy)
  }

  @Test func transientReadFailureRetriesAndRecoversWithoutMarkingFailed() async {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    fixture.http.replies[read] = [
      .failure(.unreachable),
      ScriptedCommands.error(503, "unavailable", "Busy"),
      ScriptedCommands.ok(200, readBody),
    ]
    let value = store(fixture)
    await value.read([target])
    #expect(fixture.http.count(read) == 3)
    #expect(!value.readFailed)
    #expect(!value.loading)
    #expect(value.messages[target]?.revision == 4)
  }

  @Test func nonTransientReadFailureDoesNotRetryAndReloadRecovers() async {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    fixture.http.replies[read] = [
      ScriptedCommands.error(404, "not_found", "Message not found."),
      ScriptedCommands.ok(200, readBody),
    ]
    let value = store(fixture)
    await value.read([target])
    #expect(fixture.http.count(read) == 1)
    #expect(value.readFailed)
    #expect(!value.loading)
    await value.reload()
    #expect(fixture.http.count(read) == 2)
    #expect(!value.readFailed)
    #expect(!value.loading)
    #expect(value.messages[target]?.revision == 4)
  }

  @Test func exhaustedTransientRetriesSetReadFailedAndReloadRecovers() async {
    let fixture = ComposerFixture()
    defer { try? FileManager.default.removeItem(at: fixture.base) }
    let read = "POST /api/v1/chats/chat/message-interactions/read"
    fixture.http.replies[read] = [
      .failure(.unreachable),
      .failure(.unreachable),
      .failure(.unreachable),
      ScriptedCommands.ok(200, readBody),
    ]
    let value = store(fixture)
    await value.read([target])
    #expect(fixture.http.count(read) == 3)
    #expect(value.readFailed)
    #expect(!value.loading)
    await value.reload()
    #expect(fixture.http.count(read) == 4)
    #expect(!value.readFailed)
    #expect(!value.loading)
    #expect(value.messages[target]?.revision == 4)
  }

}
