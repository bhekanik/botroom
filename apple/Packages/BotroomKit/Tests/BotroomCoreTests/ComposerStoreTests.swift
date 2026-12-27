import Foundation
import Testing
@testable import BotroomCore

final class ScriptedCommands: HTTPClient, @unchecked Sendable {
  var replies: [String: [Result<HTTPResult, TransportFailure>]] = [:]
  private(set) var requests: [(route: String, body: Data?)] = []
  var onRequest: (@Sendable (String) -> Void)?
  private let lock = NSLock()

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let route = Self.route(request)
    lock.withLock { requests.append((route, request.httpBody)) }
    onRequest?(route)
    let next: Result<HTTPResult, TransportFailure> = lock.withLock {
      guard var queue = replies[route], !queue.isEmpty else { return .failure(.unreachable) }
      let next = queue.removeFirst()
      replies[route] = queue
      return next
    }
    return try next.get()
  }

  func count(_ route: String) -> Int { lock.withLock { requests.filter { $0.route == route }.count } }
  func bodies(_ route: String) -> [Data] { lock.withLock { requests.filter { $0.route == route }.compactMap(\.body) } }

  static func route(_ request: URLRequest) -> String {
    let path = request.url?.path ?? ""
    let method = request.httpMethod ?? "GET"
    if path.hasSuffix("/messages") { return "\(method) messages" }
    if path.contains("/operations/") { return "\(method) operation" }
    if path.hasSuffix("/retry") { return "\(method) retry" }
    if path.hasSuffix("/stop") { return "\(method) stop" }
    if path.hasSuffix("/desks") { return "\(method) desks" }
    if path.hasSuffix("/details") { return "\(method) details" }
    return "\(method) \(path)"
  }

  static func ok(_ status: Int = 200, _ json: String) -> Result<HTTPResult, TransportFailure> {
    .success(HTTPResult(status: status, headers: [:], body: Data(json.utf8)))
  }

  static let meta = #""meta":{"requestId":"2b6a8c8c-3725-4a97-a915-b93a070f21bf","contractVersion":"1"}"#

  static func receipt(_ operationId: String, execution: String = "running", runId: String = "a2513737-ff9c-42fc-878f-e120eb31ae94") -> Result<HTTPResult, TransportFailure> {
    ok(202, #"{"data":{"operationId":"\#(operationId)","operation":"chat.submit","chatId":"10779.0","admission":"accepted","execution":"\#(execution)","native":{"kind":"run","runId":"\#(runId)","submissionId":10786}},\#(meta)}"#)
  }

  static func error(_ status: Int, _ code: String, _ message: String = "No.") -> Result<HTTPResult, TransportFailure> {
    ok(status, #"{"error":{"code":"\#(code)","message":"\#(message)"}}"#)
  }

  static func stopReceipt(_ status: String, operationId: String = "7f2b3a52-50a1-4b8e-9d3a-0d6d2c1f9b10") -> Result<HTTPResult, TransportFailure> {
    ok(200, #"{"data":{"operationId":"\#(operationId)","operation":"run.stop","runId":"r1","status":"\#(status)","runStatus":"running"},\#(meta)}"#)
  }
}

@MainActor
struct ComposerFixture {
  let http = ScriptedCommands()
  let base = FileManager.default.temporaryDirectory.appending(path: "composer-\(UUID().uuidString)", directoryHint: .isDirectory)
  func make(botId: String = "bot-1", chatId: String? = "10779.0", window: @escaping @MainActor () -> TranscriptWindow? = { nil },
            snapshotRun: @escaping @MainActor () -> (id: String, readStarted: ContinuousClock.Instant)? = { nil },
            snapshotStopRetry: @escaping @MainActor () -> RunStopRetry? = { nil }) -> ComposerStore {
    ComposerStore(botId: botId, address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "p",
                  client: CommandClient(http: http), storageBase: base, slowAfter: .milliseconds(50),
                  chatId: { chatId }, openChat: { "opened-chat" }, window: window, snapshotRun: snapshotRun, snapshotStopRetry: snapshotStopRetry)
  }

  var ledger: CommandLedger { CommandLedger(partition: "p", base: base) }

  nonisolated static func operationId(in body: Data) -> String {
    struct Body: Decodable { let operationId: String }
    return (try? JSONDecoder().decode(Body.self, from: body))?.operationId ?? ""
  }

  static func window(_ messages: [TranscriptMessage]) -> TranscriptWindow {
    let page = TranscriptPage(entryIds: messages.map(\.entryId), messages: messages,
                              window: .init(start: 0, total: messages.count, firstId: messages.first?.entryId, lastId: messages.last?.entryId,
                                            hasEarlier: false, hasLater: false), liveText: nil)
    return TranscriptWindow(page: page)
  }
}

@MainActor
@Suite struct ComposerSendTests {
  @Test func aSendIsWrittenToTheLedgerBeforeItGoesAndSettlesOnTheTranscript() async throws {
    let fixture = ComposerFixture()
    let ledger = fixture.ledger
    nonisolated(unsafe) var onDiskBeforePost: PendingOperation.State?
    fixture.http.onRequest = { route in
      if route == "POST messages" { onDiskBeforePost = ledger.load().first?.state }
    }
    var held = ComposerFixture.window([])
    let composer = fixture.make(window: { held })
    composer.draft = "Say hello"
    let id = await sendCapturingId(composer, fixture)
    #expect(onDiskBeforePost == .sent)
    #expect(composer.draft.isEmpty)
    #expect(composer.outgoing.map(\.state) == [.sent(steered: false)])
    #expect(composer.outgoing.first?.slow == false)
    #expect(composer.awaitingReply)
    #expect(ledger.entry(id)?.state == .accepted)
    #expect(composer.acceptedSendCount == 1)

    held = ComposerFixture.window([TranscriptMessage(id: "10785/0", entryId: "10785", speaker: .person, text: "Say hello", runId: "a2513737-ff9c-42fc-878f-e120eb31ae94")])
    composer.settle(with: held)
    #expect(composer.outgoing.isEmpty)
    #expect(ledger.entry(id)?.state == .settled)
    #expect(composer.awaitingReply)
    held = ComposerFixture.window(held.messages + [TranscriptMessage(id: "10789/0", entryId: "10789", speaker: .bot, text: "Hello!")])
    composer.settle(with: held)
    #expect(!composer.awaitingReply)
  }

  @Test func aDroppedSendIsReadNotResentAndLandsOnce() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "Book it"
    fixture.http.onRequest = { route in
      if route == "POST messages" {
        let body = fixture.http.bodies("POST messages").last!
        fixture.http.replies["GET operation"] = [ScriptedCommands.receipt(ComposerFixture.operationId(in: body))]
      }
    }
    await composer.send(working: false)
    #expect(fixture.http.count("POST messages") == 1)
    #expect(fixture.http.count("GET operation") == 1)
    #expect(composer.outgoing.map(\.state) == [.sent(steered: false)])
    #expect(composer.notice == nil)
    #expect(composer.draft.isEmpty)
  }

  @Test func aSendTheServerNeverAdmittedComesBackAndSendAgainReusesItsIdentity() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "Book it"
    fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found", "Operation not found.")]
    await composer.send(working: false)
    #expect(composer.notice == .notLanded)
    #expect(composer.draft == "Book it")
    #expect(composer.outgoing.isEmpty)
    #expect(!composer.awaitingReply)

    let first = try #require(fixture.http.bodies("POST messages").first)
    fixture.http.replies["POST messages"] = [ScriptedCommands.receipt(ComposerFixture.operationId(in: first))]
    await composer.send(working: false)
    let bodies = fixture.http.bodies("POST messages")
    #expect(bodies.count == 2)
    #expect(bodies[0] == bodies[1])
    #expect(composer.notice == nil)
    #expect(composer.draft.isEmpty)
  }

  @Test func whenTheReadFailsTheWordsComeBackAndCheckReadsAgain() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "Book it"
    await composer.send(working: false)
    #expect(composer.notice == .mayHaveGone)
    #expect(composer.draft == "Book it")
    let body = try #require(fixture.http.bodies("POST messages").first)
    fixture.http.replies["GET operation"] = [ScriptedCommands.receipt(ComposerFixture.operationId(in: body))]
    await composer.check()
    #expect(composer.notice == nil)
    #expect(composer.draft.isEmpty)
    #expect(fixture.http.count("POST messages") == 1)
  }

  @Test func aRefusalShowsTheServersSentenceAndNeverReads() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "x"
    fixture.http.replies["POST messages"] = [ScriptedCommands.error(422, "invalid_input", "Send a valid operationId, text and attachmentIds.")]
    await composer.send(working: false)
    #expect(composer.notice == .refused("Send a valid operationId, text and attachmentIds."))
    #expect(composer.draft == "x")
    #expect(composer.acceptedSendCount == 0)
    #expect(fixture.http.count("GET operation") == 0)
  }

  @Test func aForbiddenRefusalShowsTheServersSentenceAndNeverReads() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make()
    composer.draft = "Steer now"
    fixture.http.replies["POST messages"] = [ScriptedCommands.error(403, "operation_denied", "Wait for this turn to finish before sending this input.")]
    await composer.send(working: true)
    #expect(composer.notice == .refused("Wait for this turn to finish before sending this input."))
    #expect(composer.draft == "Steer now")
    #expect(composer.acceptedSendCount == 0)
    #expect(fixture.http.count("GET operation") == 0)
  }

  @Test func theFirstSendOpensTheDesk() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make(chatId: nil)
    composer.draft = "Hi"
    await composer.send(working: false)
    #expect(fixture.http.requests.first?.route == "POST messages")
    #expect(fixture.ledger.load().first?.target == "opened-chat")
  }

  private func sendCapturingId(_ composer: ComposerStore, _ fixture: ComposerFixture) async -> String {
    nonisolated(unsafe) var id = ""
    fixture.http.onRequest = { [onRequest = fixture.http.onRequest] route in
      onRequest?(route)
      if route == "POST messages" {
        id = ComposerFixture.operationId(in: fixture.http.bodies("POST messages").last!)
        fixture.http.replies["POST messages"] = [ScriptedCommands.receipt(id)]
      }
    }
    await composer.send(working: false)
    return id
  }
}

@MainActor
@Suite struct ComposerStopTests {

  @Test func stopUsesTheReceiptsRunAndSaysStoppingUntilTheActivityChanges() async throws {
    let fixture = ComposerFixture()
    let earlier = ContinuousClock.now
    let composer = fixture.make(snapshotRun: { ("older-snapshot-run", earlier) })
    composer.draft = "Count to 3000"
    fixture.http.onRequest = { route in
      if route == "POST messages" {
        let body = fixture.http.bodies("POST messages").last!
        fixture.http.replies["POST messages"] = [ScriptedCommands.receipt(ComposerFixture.operationId(in: body), runId: "r1")]
      }
    }
    await composer.send(working: false)
    #expect(composer.activeRunId() == "r1")
    fixture.http.replies["POST stop"] = [ScriptedCommands.stopReceipt("cancellation_requested")]
    await composer.stop()
    #expect(composer.stopping)
    #expect(!composer.stopPressed)
    composer.activityChanged()
    #expect(!composer.stopping)
    #expect(!composer.awaitingReply)
  }

  @Test func aSavedStopRetrySurvivesReopeningAndKeepsItsOperationIdAndRevision() async throws {
    let fixture = ComposerFixture()
    let id = CommandClient.newOperationId()
    let row = try JSONDecoder().decode(RunChat.self, from: Data(
      #"{"id":"10779.0","botId":"bot-1","busy":false,"lastRunId":"r1","lastRunStatus":"cancelled","stopRetry":{"runId":"r1","operationId":"\#(id)","expectedRevision":42}}"#.utf8))
    let earlier = ContinuousClock.now
    let composer = fixture.make(snapshotRun: { ("r1", earlier) }, snapshotStopRetry: { row.stopRetry })
    #expect(composer.stopRetry?.operationId == id)
    #expect(composer.notice == nil)
    #expect(composer.hasStopFeedback)
    await composer.retryStop()
    #expect(composer.notice == .stopUnknown)
    fixture.http.replies["POST stop"] = [ScriptedCommands.stopReceipt("cancellation_requested")]
    let reopened = fixture.make(snapshotRun: { ("r1", earlier) }, snapshotStopRetry: { row.stopRetry })
    await reopened.retryStop()
    #expect(reopened.stopRetry == nil)
    #expect(!reopened.hasStopFeedback)
    #expect(!reopened.stopping)
    let bodies = fixture.http.bodies("POST stop")
    #expect(bodies.count == 2)
    for body in bodies {
      let request = try #require(JSONSerialization.jsonObject(with: body) as? [String: Any])
      #expect(request["operationId"] as? String == id)
      #expect(request["expectedRevision"] as? Int == 42)
    }
  }

  @Test(arguments: [false, true])
  func aStopThatDidNotFinishCanBeDismissedAndStaysAwayAfterReopening(afterTryingAgain: Bool) async {
    let fixture = ComposerFixture()
    let first = RunStopRetry(runId: "r1", operationId: CommandClient.newOperationId(), expectedRevision: 42)
    let second = RunStopRetry(runId: "r1", operationId: CommandClient.newOperationId(), expectedRevision: 43)
    let earlier = ContinuousClock.now
    let composer = fixture.make(snapshotRun: { ("r1", earlier) }, snapshotStopRetry: { first })
    if afterTryingAgain {
      await composer.retryStop()
      #expect(composer.notice == .stopUnknown)
    }
    #expect(composer.hasStopFeedback)
    composer.dismissStop()
    #expect(composer.notice == nil)
    #expect(composer.stopRetry == nil)
    #expect(!composer.hasStopFeedback)
    let reopened = fixture.make(snapshotRun: { ("r1", earlier) }, snapshotStopRetry: { first })
    await reopened.recover()
    #expect(!reopened.hasStopFeedback)
    let later = fixture.make(snapshotRun: { ("r1", earlier) }, snapshotStopRetry: { second })
    #expect(later.stopRetry == second)
  }

  @Test func aSavedStopRetryIgnoresAReplacedRunAndWaitsForFreshStateOnConflict() async {
    let fixture = ComposerFixture()
    let retry = RunStopRetry(runId: "r1", operationId: CommandClient.newOperationId(), expectedRevision: nil)
    let started = ContinuousClock.now
    let replaced = fixture.make(snapshotRun: { ("r2", started) }, snapshotStopRetry: { retry })
    #expect(replaced.stopRetry == nil)
    await replaced.retryStop()
    #expect(fixture.http.count("POST stop") == 0)

    fixture.http.replies["POST stop"] = [ScriptedCommands.error(409, "idempotency_conflict", "New work started.")]
    var currentRead = started
    let current = fixture.make(snapshotRun: { ("r1", currentRead) }, snapshotStopRetry: { retry })
    await current.retryStop()
    #expect(current.stopRetry == nil)
    #expect(current.notice == .stopRefused("New work started."))
    await current.retryStop()
    #expect(fixture.http.count("POST stop") == 1)

    currentRead = .now
    #expect(current.stopRetry == retry)
    await current.retryStop()
    #expect(fixture.ledger.entry(retry.operationId)?.state == .unknown)
    #expect(fixture.http.count("POST stop") == 2)
  }

  @Test func anUnknownStopIsCheckedByReadingTheOperationBeforeReplaying() async throws {
    let fixture = ComposerFixture()
    let window = ComposerFixture.window([TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "go", runId: "r9")])
    let composer = fixture.make(window: { window })
    await composer.stop()
    #expect(composer.notice == .stopUnknown)
    let firstId = ComposerFixture.operationId(in: try #require(fixture.http.bodies("POST stop").first))
    fixture.http.replies["GET operation"] = [ScriptedCommands.stopReceipt("unknown", operationId: firstId)]
    fixture.http.replies["POST stop"] = [ScriptedCommands.stopReceipt("already_terminal", operationId: firstId)]
    await composer.check()
    #expect(fixture.http.count("GET operation") == 1)
    #expect(composer.notice == nil)
    #expect(!composer.stopping)
    let ids = fixture.http.bodies("POST stop").map(ComposerFixture.operationId(in:))
    #expect(ids.count == 2)
    #expect(ids[0] == ids[1])
  }

  @Test func anUnknownStopThatNeverReachedTheServerDoesNotPostANewStop() async throws {
    let fixture = ComposerFixture()
    let window = ComposerFixture.window([TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "go", runId: "r9")])
    let composer = fixture.make(window: { window })
    await composer.stop()
    #expect(composer.notice == .stopUnknown)
    let firstId = ComposerFixture.operationId(in: try #require(fixture.http.bodies("POST stop").first))
    fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found", "Operation not found.")]
    await composer.check()
    #expect(fixture.http.count("GET operation") == 1)
    #expect(fixture.http.count("POST stop") == 1)
    #expect(composer.notice == nil)
    #expect(fixture.ledger.entry(firstId)?.state == .settled)
  }

  @Test func anUnknownStopAlreadyFinishedOnTheServerSettlesWithoutReposting() async throws {
    let fixture = ComposerFixture()
    let window = ComposerFixture.window([TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "go", runId: "r9")])
    let composer = fixture.make(window: { window })
    await composer.stop()
    #expect(composer.notice == .stopUnknown)
    let firstId = ComposerFixture.operationId(in: try #require(fixture.http.bodies("POST stop").first))
    fixture.http.replies["GET operation"] = [ScriptedCommands.stopReceipt("already_terminal", operationId: firstId)]
    await composer.check()
    #expect(fixture.http.count("GET operation") == 1)
    #expect(fixture.http.count("POST stop") == 1)
    #expect(composer.notice == nil)
    #expect(fixture.ledger.entry(firstId)?.state == .settled)
  }

  @Test func aPendingStopPostResponseKeepsLocalRecoveryOpen() async throws {
    let fixture = ComposerFixture()
    let window = ComposerFixture.window([TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "go", runId: "r9")])
    let composer = fixture.make(window: { window })
    fixture.http.replies["POST stop"] = [ScriptedCommands.stopReceipt("pending")]
    await composer.stop()
    let id = ComposerFixture.operationId(in: try #require(fixture.http.bodies("POST stop").first))
    #expect(composer.notice == .stopUnknown)
    #expect(composer.needsStopCheck)
    #expect(fixture.ledger.entry(id)?.state != .settled)
  }

  @Test func anUnknownStopStillPendingOnTheServerKeepsCheckWithoutReposting() async throws {
    let fixture = ComposerFixture()
    let window = ComposerFixture.window([TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "go", runId: "r9")])
    let composer = fixture.make(window: { window })
    await composer.stop()
    #expect(composer.notice == .stopUnknown)
    let firstId = ComposerFixture.operationId(in: try #require(fixture.http.bodies("POST stop").first))
    fixture.http.replies["GET operation"] = [ScriptedCommands.stopReceipt("pending", operationId: firstId)]
    await composer.check()
    #expect(fixture.http.count("GET operation") == 1)
    #expect(fixture.http.count("POST stop") == 1)
    #expect(composer.notice == .stopUnknown)
    #expect(fixture.ledger.entry(firstId)?.state != .settled)
  }

  @Test func checkDoesNotReplayADifferentSavedStopRetry() async throws {
    let fixture = ComposerFixture()
    let window = ComposerFixture.window([TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "go", runId: "r9")])
    let started = ContinuousClock.now
    var saved: RunStopRetry? = nil
    let composer = fixture.make(window: { window }, snapshotRun: { ("r9", started) }, snapshotStopRetry: { saved })
    await composer.stop()
    let firstId = ComposerFixture.operationId(in: try #require(fixture.http.bodies("POST stop").first))
    let otherId = CommandClient.newOperationId()
    saved = RunStopRetry(runId: "r9", operationId: otherId, expectedRevision: 7)
    #expect(composer.needsStopCheck)
    fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found", "Operation not found.")]
    await composer.check()
    #expect(fixture.http.count("GET operation") == 1)
    #expect(fixture.http.count("POST stop") == 1)
    #expect(fixture.http.requests.last?.route == "GET operation")
    #expect(composer.notice == nil)
    #expect(!composer.needsStopCheck)
    #expect(fixture.ledger.entry(firstId)?.state == .settled)
  }
}

@MainActor
@Suite struct ComposerRecoveryTests {
  @Test func aSendLeftByAKilledAppIsReadBeforeTheDraftIsOffered() async throws {
    let fixture = ComposerFixture()
    let id = CommandClient.newOperationId()
    var entry = PendingOperation(id: id, kind: .chatSubmit, target: "10779.0", body: CommandClient.submitBody(operationId: id, text: "left behind"),
                                 createdAt: .now.addingTimeInterval(-120), state: .sent, botId: "bot-1")
    entry.lastAttemptAt = .now.addingTimeInterval(-120)
    try fixture.ledger.upsert(entry)
    fixture.http.replies["GET operation"] = [ScriptedCommands.error(404, "not_found")]
    let composer = fixture.make()
    await composer.recover()
    #expect(composer.draft == "left behind")
    #expect(composer.notice == .notLanded)
    #expect(fixture.http.count("POST messages") == 0)
  }

  @Test func aFailedReadNeverMovesAnAcceptedSendBackwards() async throws {
    let fixture = ComposerFixture()
    let id = CommandClient.newOperationId()
    var entry = PendingOperation(id: id, kind: .chatSubmit, target: "10779.0", body: CommandClient.submitBody(operationId: id, text: "already in"),
                                 createdAt: .now.addingTimeInterval(-120), state: .accepted, botId: "bot-1")
    entry.lastAttemptAt = .now.addingTimeInterval(-120)
    try fixture.ledger.upsert(entry)
    let composer = fixture.make()
    await composer.recover()
    #expect(fixture.http.count("GET operation") == 1)
    #expect(fixture.ledger.entry(id)?.state == .accepted)
    #expect(composer.draft.isEmpty)
    #expect(composer.notice != .mayHaveGone)
    #expect(fixture.http.count("POST messages") == 0)
  }

}

@MainActor
@Suite struct DraftTests {
  @Test func draftsArePerBotAndSurviveARelaunch() async throws {
    let fixture = ComposerFixture()
    let first = fixture.make(botId: "a")
    first.draft = "for a"
    first.flushDraft()
    let other = fixture.make(botId: "b")
    #expect(other.draft.isEmpty)
    #expect(fixture.make(botId: "a").draft == "for a")
  }

  @Test func aDraftIsWrittenAfterTheDelay() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make(botId: "a")
    composer.draft = "typing"
    for _ in 0..<100 {
      if DraftStore(partition: "p", base: fixture.base).load(botId: "a") == "typing" { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(composer.draft == "typing")
    #expect(fixture.make(botId: "a").draft == "typing")
  }

  @Test func signOutWipesDraftsAndTheLedgerButA401KeepsThem() async throws {
    let fixture = ComposerFixture()
    let composer = fixture.make(botId: "a")
    composer.draft = "keep me"
    composer.flushDraft()
    try fixture.ledger.upsert(PendingOperation(id: "x", kind: .chatSubmit, target: "c", body: Data()))
    let cache = RosterCache(base: fixture.base)
    cache.save([RosterBot(id: "a", name: "A")], partition: "p")
    cache.wipeRoster(partition: "p")
    #expect(cache.load(partition: "p") == nil)
    #expect(fixture.make(botId: "a").draft == "keep me")
    #expect(fixture.ledger.entry("x") != nil)
    cache.wipe(partition: "p")
    #expect(fixture.make(botId: "a").draft.isEmpty)
    #expect(fixture.ledger.entry("x") == nil)
  }
}
