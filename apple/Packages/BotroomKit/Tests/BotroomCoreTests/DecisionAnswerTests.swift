import Foundation
import Testing
@testable import BotroomCore

private func temporaryFolder() -> URL { FileManager.default.temporaryDirectory.appending(path: UUID().uuidString) }

@Suite struct PolicyCardAnswerTests {
  func answerer(_ server: ScriptedServer) -> ApprovalAnswerer {
    ApprovalAnswerer(client: NotificationsClient(http: server), ledger: AnswerLedger(base: temporaryFolder()))
  }

  func answer(_ server: ScriptedServer, _ decision: ApprovalAnswer = .allow, edit: EmailEdit? = nil) async -> ApprovalAnswerer.Outcome {
    await answerer(server).answer(policyCard: CardFixtures.card(CardFixtures.send()), decision: decision, edit: edit, chatId: "c1", profile: CardFixtures.profile, cookie: "tok")
  }

  @Test func theDecisionCarriesTheCardsFingerprintAndAnEditedMessage() async throws {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy-cards/p1/decision", CardFixtures.decided("approved"))
    let edit = EmailEdit(to: ["sam@example.com"], cc: nil, bcc: nil, subject: "Invoice", body: "Changed")
    #expect(await answer(server, .allow, edit: edit) == .settled)
    let body = server.json(try #require(server.requests("POST /api/v1/policy-cards/p1/decision").first))
    #expect(body["fingerprint"] as? String == "fp-1")
    #expect(body["decision"] as? String == "allow")
    #expect((body["emailEdit"] as? [String: Any])?["body"] as? String == "Changed")
    #expect(server.requests("GET /api/v1/workspace").isEmpty)
  }

  @Test func aCardChangedSinceItWasOpenedIsReportedAndNeverForced() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy-cards/p1/decision", ScriptedServer.error(400, "invalid_input"))
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send(fingerprint: "fp-2", revision: 4)]))
    #expect(await answer(server) == .changed)
    #expect(server.requests("POST /api/v1/policy-cards/p1/decision").count == 1)
  }

  @Test func aCardThatExpiredWhileOpenIsExpired() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy-cards/p1/decision", ScriptedServer.error(400, "invalid_input"))
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send(status: "expired")]))
    #expect(await answer(server) == .expired)
  }

  @Test func aLostAnswerThatTheServerRecordedIsSettledWithoutResending() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy-cards/p1/decision", .failure(.unreachable))
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send(status: "approved")]))
    #expect(await answer(server) == .settled)
    #expect(server.requests("POST /api/v1/policy-cards/p1/decision").count == 1)
  }

  @Test func whenNeitherTheAnswerNorTheCheckGetsThroughTheOutcomeIsUnknownAndNothingIsResent() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy-cards/p1/decision", .failure(.unreachable))
    server.on("GET /api/v1/workspace", .failure(.unreachable))
    #expect(await answer(server) == .unknown)
    #expect(server.requests("POST /api/v1/policy-cards/p1/decision").count == 1)
  }

  @Test func offlineFailsBeforeAnythingIsSentAndASignedOutServerSaysSo() async {
    let offline = ScriptedServer()
    offline.on("POST /api/v1/policy-cards/p1/decision", .failure(.offline))
    #expect(await answer(offline) == .failed)
    #expect(offline.requests("GET /api/v1/workspace").isEmpty)

    let signedOut = ScriptedServer()
    signedOut.on("POST /api/v1/policy-cards/p1/decision", ScriptedServer.error(401, "auth_required"))
    #expect(await answer(signedOut) == .signedOut)
  }

  @Test func aStillPendingUnchangedCardAfterARefusalFailsSoItCanBeAnsweredAgain() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy-cards/p1/decision", ScriptedServer.error(503, "unavailable"))
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]))
    #expect(await answer(server) == .failed)
  }

  @Test func undoRevokesEveryCapabilityTheGrantMadeAndStopsAtTheFirstFailure() async {
    let server = ScriptedServer()
    server.on("POST /api/v1/trust/capabilities/cap-1/revoke", ScriptedServer.ok(#"{"capabilities":[]}"#))
    server.on("POST /api/v1/trust/capabilities/cap-2/revoke", ScriptedServer.error(403, "forbidden"))
    let outcome = await answerer(server).revoke(capabilityIds: ["cap-1", "cap-2", "cap-3"], profile: CardFixtures.profile, cookie: "tok")
    #expect(outcome == .failed)
    #expect(server.requests("POST /api/v1/trust/capabilities/cap-3/revoke").isEmpty)
  }
}

@MainActor @Suite struct DecisionCardStoreTests {
  func store(_ server: ScriptedServer, held: Bool = false) -> DecisionCardStore {
    let notifications = NotificationsClient(http: server)
    return DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: notifications,
                             answerer: ApprovalAnswerer(client: notifications, ledger: AnswerLedger(base: temporaryFolder())),
                             commands: CommandClient(http: server), isHeld: { held })
  }

  @Test func aReadOnlyCardWaitsBehindAnAnswerableCardAndCanBeHidden() async throws {
    let server = ScriptedServer()
    let id = UUID().uuidString
    let shell = CardFixtures.shell(id: id, created: 1)
    let data = CardFixtures.workspace(policy: [shell, CardFixtures.send()], extra: ["workers": []])
    server.on("GET /api/v1/workspace", .result(HTTPResult(status: 200, headers: [:], body: data)))
    let cards = store(server)
    await cards.refresh()
    #expect(cards.pending.map(\.id) == ["policy-p1", "policy-" + id])
    let first = try #require(cards.pending.first)
    cards.dismissReadOnly(first)
    #expect(cards.pending.count == 2)
    cards.dismissReadOnly(try #require(cards.pending.last))
    #expect(cards.pending == [first])
    #expect(cards.slots(bot: "B", zone: .gmt, notBefore: nil).map(\.id) == [first.id])
  }

  @Test func onlyTheOldestAskShowsAndTheRestWaitBehindIt() async {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.shell(), CardFixtures.send()]))
    let store = store(server)
    await store.refresh()
    #expect(store.pending.count == 2)
    let slots = store.slots(bot: "B", zone: .gmt, notBefore: nil)
    #expect(slots.map(\.id) == ["policy-p1"])
  }

  @Test func nothingSettlesBeforeTheServerAnswersAndASettledOneTimeAllowLeavesNothing() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.shell(offer: false)]), CardFixtures.reply(policy: [CardFixtures.shell(status: "approved", offer: false)]))
    server.hold("POST /api/v1/policy-cards/p2/decision")
    server.on("POST /api/v1/policy-cards/p2/decision", ScriptedServer.ok(#"{"id":"p2","chatId":"c1","requestKey":"k","fingerprint":"fp-p2","revision":2,"payload":{"kind":"job"},"status":"approved","deadline":1,"created":1}"#))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    let task = Task { await store.answer(card, .allow) }
    await server.waitForHeld()
    #expect(store.activity(for: card.id).busy == .deciding(.allow))
    #expect(store.settledHere[card.id] == nil)
    server.release()
    await task.value
    #expect(store.activity(for: card.id).busy == nil)
    #expect(store.pending.isEmpty)
    #expect(store.slots(bot: "B", zone: .gmt, notBefore: nil).isEmpty)
  }

  @Test func whileHeldNothingIsSent() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]))
    let store = store(server, held: true)
    await store.refresh()
    await store.answer(try #require(store.pending.first), .allow)
    #expect(server.requests("POST /api/v1/policy-cards/p1/decision").isEmpty)
  }

  @Test func aSecondPressWhileDecidingIsIgnored() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]))
    server.hold("POST /api/v1/policy-cards/p1/decision")
    server.on("POST /api/v1/policy-cards/p1/decision", CardFixtures.decided("denied"))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    let first = Task { await store.answer(card, .deny) }
    await server.waitForHeld()
    await store.answer(card, .allow)
    server.release()
    await first.value
    #expect(server.requests("POST /api/v1/policy-cards/p1/decision").count == 1)
  }

  @Test func aChangedCardShowsTheNoticeAndReadsItAgain() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]), CardFixtures.reply(policy: [CardFixtures.send(fingerprint: "fp-2", revision: 4)]))
    server.on("POST /api/v1/policy-cards/p1/decision", ScriptedServer.error(400, "invalid_input"))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, .allow)
    #expect(store.activity(for: card.id).notice == .changed)
    #expect(store.card(card.id)?.fingerprint == "fp-2")
  }

  @Test func askingForAChangeDeclinesTheEmailThenSendsOneMessageAndRetriesReuseTheOperation() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]), CardFixtures.reply(policy: [CardFixtures.send(status: "denied")]))
    server.on("POST /api/v1/policy-cards/p1/decision", CardFixtures.decided("denied"))
    server.on("POST /api/v1/chats/c1/messages", .failure(.unreachable))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.requestChange(card, note: "Leave out the amount")
    #expect(store.activity(for: card.id).notice == .askUnknown)
    #expect(store.activity(for: card.id).failedRevisionNote == "Leave out the amount")
    let denied = try #require(store.card(card.id))
    #expect(denied.status == .denied)
    let firstMessage = try #require(server.requests("POST /api/v1/chats/c1/messages").first)
    let opId = try #require(server.json(firstMessage)["operationId"] as? String)
    server.replace("POST /api/v1/chats/c1/messages",
                   ScriptedServer.ok(#"{"operationId":"\#(opId)","operation":"chat.submit","chatId":"c1","admission":"accepted","execution":"running","native":{"kind":"run","runId":"r1","submissionId":1}}"#, status: 202))
    await store.requestChange(denied, note: "Leave out the amount")
    #expect(store.activity(for: card.id).askSent)
    #expect(store.activity(for: card.id).failedRevisionNote == nil)
    let ids = server.requests("POST /api/v1/chats/c1/messages").map { server.json($0)["operationId"] as? String }
    #expect(ids.count == 2 && ids[0] == ids[1])
    let text = server.json(try #require(server.requests("POST /api/v1/chats/c1/messages").first))["text"] as? String
    #expect(text?.contains("approval card p1") == true && text?.contains("Leave out the amount") == true)
    #expect(server.requests("POST /api/v1/policy-cards/p1/decision").count == 1)
  }

  @Test func dismissingAFailedRevisionClearsItsNoteAndNotice() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]), CardFixtures.reply(policy: [CardFixtures.send(status: "denied")]))
    server.on("POST /api/v1/policy-cards/p1/decision", CardFixtures.decided("denied"))
    server.on("POST /api/v1/chats/c1/messages", .failure(.unreachable))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.requestChange(card, note: "Shorten the intro")
    #expect(store.activity(for: card.id).failedRevisionNote == "Shorten the intro")
    #expect(store.activity(for: card.id).notice == .askUnknown)
    store.dismissRevision(card.id)
    #expect(store.activity(for: card.id).failedRevisionNote == nil)
    #expect(store.activity(for: card.id).notice == nil)
  }

  @Test func requestChangeMarksDeniedOfflineAndHandlesSubmitRefusalWithFreshOperation() async throws {
    let offline = ScriptedServer()
    offline.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]), .failure(.unreachable), CardFixtures.reply(policy: [CardFixtures.send(status: "denied")]))
    offline.on("POST /api/v1/policy-cards/p1/decision", CardFixtures.decided("denied"))
    offline.on("POST /api/v1/chats/c1/messages", .failure(.unreachable))
    let offlineStore = store(offline)
    await offlineStore.refresh()
    let pendingCard = try #require(offlineStore.pending.first)
    await offlineStore.requestChange(pendingCard, note: "Trim paragraph two")
    #expect(offlineStore.settledHere[pendingCard.id] == .deny)
    #expect(offlineStore.pending.isEmpty)
    #expect(offlineStore.activity(for: pendingCard.id).failedRevisionNote == "Trim paragraph two")
    let firstMsg = try #require(offline.requests("POST /api/v1/chats/c1/messages").first)
    let firstOp = try #require(offline.json(firstMsg)["operationId"] as? String)
    offline.replace("POST /api/v1/chats/c1/messages",
                    ScriptedServer.ok(#"{"operationId":"\#(firstOp)","operation":"chat.submit","chatId":"c1","admission":"accepted","execution":"running","native":{"kind":"run","runId":"r1","submissionId":1}}"#, status: 202))
    await offlineStore.requestChange(pendingCard, note: "Trim paragraph two")
    #expect(offlineStore.activity(for: pendingCard.id).askSent)
    #expect(offline.requests("POST /api/v1/policy-cards/p1/decision").count == 1)

    let refused = ScriptedServer()
    refused.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]), CardFixtures.reply(policy: [CardFixtures.send(status: "denied")]))
    refused.on("POST /api/v1/policy-cards/p1/decision", CardFixtures.decided("denied"))
    refused.on("POST /api/v1/chats/c1/messages", .result(HTTPResult(status: 422, headers: [:], body: Data(#"{"error":{"code":"too_long","message":"Message is too long."}}"#.utf8))))
    let refusedStore = store(refused)
    await refusedStore.refresh()
    let card = try #require(refusedStore.pending.first)
    await refusedStore.requestChange(card, note: "Keep it brief")
    #expect(refusedStore.activity(for: card.id).notice == .refused("Message is too long."))
    #expect(refusedStore.activity(for: card.id).failedRevisionNote == "Keep it brief")
    let refusedFirst = try #require(refused.requests("POST /api/v1/chats/c1/messages").first)
    let refusedOp = try #require(refused.json(refusedFirst)["operationId"] as? String)
    let updatedCard = try #require(refusedStore.card(card.id))
    await refusedStore.requestChange(updatedCard, note: "Keep it brief")
    let refusedSecond = try #require(refused.requests("POST /api/v1/chats/c1/messages").last)
    let secondOp = try #require(refused.json(refusedSecond)["operationId"] as? String)
    #expect(secondOp != refusedOp)
    refusedStore.dismissRevision(card.id)
    #expect(refusedStore.activity(for: card.id).notice == nil && refusedStore.activity(for: card.id).failedRevisionNote == nil)
  }

  @Test func undoRevokesTheGrantAndMarksItUndone() async throws {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.shell(status: "approved", granted: true, capabilityIds: ["cap-1"])]))
    server.on("POST /api/v1/trust/capabilities/cap-1/revoke", ScriptedServer.ok(#"{"capabilities":[]}"#))
    let store = store(server)
    await store.refresh()
    let card = try #require(store.cards.first)
    await store.undo(card, bot: "DevBot", zone: .gmt)
    #expect(store.activity(for: card.id).undone)
    #expect(server.requests("POST /api/v1/trust/capabilities/cap-1/revoke").count == 1)
  }

  @Test func aCardThatAppearsAfterTheFirstReadArrivesAndOneAlreadyThereDoesNot() async {
    let server = ScriptedServer()
    server.on("GET /api/v1/workspace", CardFixtures.reply(policy: [CardFixtures.send()]), CardFixtures.reply(policy: [CardFixtures.send(), CardFixtures.shell()]))
    let store = store(server)
    await store.refresh()
    #expect(store.arrivals.isEmpty)
    await store.refresh()
    #expect(store.arrivals == ["policy-p2"])
  }
}

@Suite struct ApprovalAnswererOutcomeTests {
  func answerer(_ server: ScriptedServer) -> ApprovalAnswerer {
    ApprovalAnswerer(client: NotificationsClient(http: server), ledger: AnswerLedger(base: temporaryFolder()), makeOperationId: { "op-1" })
  }

  @Test func aConflictAfterTheCardMovedOnIsChangedAndAnUnreadableRecheckIsUnknown() async {
    let moved = ScriptedServer()
    moved.on("GET /api/v1/approvals/a1", ScriptedServer.approval("pending"), ScriptedServer.approval("pending", updated: 9))
    moved.on("POST /api/v1/approvals/a1/decision", ScriptedServer.error(409, "conflict"))
    #expect(await answerer(moved).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: CardFixtures.profile, cookie: "tok") == .changed)

    let lost = ScriptedServer()
    lost.on("GET /api/v1/approvals/a1", ScriptedServer.approval("pending"), .failure(.unreachable))
    lost.on("POST /api/v1/approvals/a1/decision", .failure(.unreachable))
    #expect(await answerer(lost).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: CardFixtures.profile, cookie: "tok") == .unknown)
    #expect(lost.requests("POST /api/v1/approvals/a1/decision").count == 1)
  }

  @Test func anExpiredApprovalIsExpiredAndOneDecidedTheOtherWayIsChanged() async {
    let expired = ScriptedServer()
    expired.on("GET /api/v1/approvals/a1", ScriptedServer.approval("expired"))
    #expect(await answerer(expired).answer(approvalId: "a1", card: "approval-a1", decision: .allow, profile: CardFixtures.profile, cookie: "tok") == .expired)
    let other = ScriptedServer()
    other.on("GET /api/v1/approvals/a1", ScriptedServer.approval("approved", decision: "allow"))
    #expect(await answerer(other).answer(approvalId: "a1", card: "approval-a1", decision: .deny, profile: CardFixtures.profile, cookie: "tok") == .changed)
  }
}
