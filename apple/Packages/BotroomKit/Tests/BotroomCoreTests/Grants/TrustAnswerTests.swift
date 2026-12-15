import Foundation
import Testing
@testable import BotroomCore

@Suite struct TrustAnswerTests {
  private let read = "GET /api/v1/workspace"

  private func send(_ server: ScriptedServer, _ kind: TrustKind, _ answer: CardAnswer? = nil) async -> AskResult {
    await GrantFixtures.send(server, kind.row(), answer ?? kind.yes, secret: answer == nil ? await kind.secret : nil)
  }

  @Test(arguments: TrustKind.allCases) func eachAnswerPostsOnceAndItsReceiptSettlesIt(_ kind: TrustKind) async throws {
    let server = ScriptedServer()
    server.on(kind.path, AskFixtures.receipt(kind.row(kind.accepted)))
    #expect(await send(server, kind).outcome == .settled)
    #expect(server.sent.count == 1 && server.json(server.sent[0])["fingerprint"] as? String == kind.card.fingerprint)
    guard let no = kind.no else { return }
    let refusing = ScriptedServer()
    refusing.on(kind.path, AskFixtures.receipt(kind.row(kind.refused)))
    #expect(await send(refusing, kind, no).outcome == .settled)
    #expect(refusing.sent.count == 1)
  }

  @Test func aGrantSendsOnlyThePersonsChoiceAndNothingThatCouldWidenIt() async throws {
    for choice in [GrantChoice(expiry: .days30, scope: .bot), GrantChoice(expiry: .days90, scope: .account)] {
      let server = ScriptedServer()
      server.on(TrustKind.grant.path, ScriptedServer.error(503, "unavailable"))
      _ = await send(server, .grant, .grant(choice))
      let body = server.json(try #require(server.requests(TrustKind.grant.path).first))
      #expect(Set(body.keys) == ["fingerprint", "decision", "remember", "grant", "expiry", "scope"])
      #expect(body["fingerprint"] as? String == "fg" && body["decision"] as? String == "allow" && body["remember"] as? Bool == false && body["grant"] as? Bool == true)
      #expect(body["expiry"] as? String == choice.expiry.rawValue && body["scope"] as? String == choice.scope.rawValue)
    }
  }

  @Test func eachOtherAnswerSendsExactlyTheWebsFields() async throws {
    func body(_ kind: TrustKind, _ answer: CardAnswer? = nil) async throws -> [String: Any] {
      let server = ScriptedServer()
      server.on(kind.path, AskFixtures.receipt(kind.row(kind.accepted)))
      _ = await send(server, kind, answer)
      return server.json(try #require(server.requests(kind.path).first))
    }
    let task = try await body(.task), goal = try await body(.goal), declined = try await body(.goal, .dontGoAhead), narrow = try await body(.narrow), vault = try await body(.vault)
    #expect(Set(task.keys) == ["fingerprint", "decision"] && Set(declined.keys) == ["fingerprint", "decision"] && declined["decision"] as? String == "deny")
    #expect(goal["goal"] as? [String: Int] == ["endsInDays": 14, "spendLimitMicros": 2_000_000])
    #expect(narrow as? [String: String] == ["fingerprint": "fn", "workspaceId": "household", "path": "council-tax"])
    #expect(Set(vault.keys) == ["chatId", "fingerprint", "actionId", "action"] && vault["action"] as? String == "allow" && vault["chatId"] as? String == "c1")
    for kind in [TrustKind.access, .fill] { #expect(Set(try await body(kind).keys) == ["fingerprint", "decision"]) }
  }

  @Test(arguments: TrustKind.allCases) func aLostReplyIsReadBackAndNeverSentAgain(_ kind: TrustKind) async {
    for lost in [ScriptedServer.Reply.failure(.unreachable), ScriptedServer.error(503, "unavailable"), ScriptedServer.ok("{}")] {
      let server = ScriptedServer()
      server.on(kind.path, lost)
      server.on(read, GrantFixtures.reply([kind.row(kind.accepted)]))
      #expect(await send(server, kind).outcome == .settled)
      #expect(server.requests(kind.path).count == 1 && server.requests(read).count == 1)
    }
    let missed = ScriptedServer()
    missed.on(kind.path, .failure(.unreachable))
    missed.on(read, GrantFixtures.reply([kind.row()]))
    #expect(await send(missed, kind).outcome == .failed)
    let blind = ScriptedServer()
    blind.on(kind.path, .failure(.unreachable))
    blind.on(read, .failure(.unreachable))
    #expect(await send(blind, kind).outcome == .unknown)
    #expect(missed.requests(kind.path).count == 1 && blind.requests(kind.path).count == 1)
  }

  @Test(arguments: TrustKind.allCases) func aFingerprintThatMovedOrAnAnswerGivenElsewhereIsChanged(_ kind: TrustKind) async {
    let moved = ScriptedServer()
    moved.on(kind.path, AskFixtures.refusal(kind.stale))
    moved.on(read, GrantFixtures.reply([kind.row(fingerprint: "other")]))
    #expect(await send(moved, kind).outcome == .changed)
    let stale = ScriptedServer()
    stale.on(kind.path, AskFixtures.refusal(kind.stale))
    stale.on(read, GrantFixtures.reply([kind.row()]))
    #expect(await send(stale, kind).outcome == .changed)
    let elsewhere = ScriptedServer()
    elsewhere.on(kind.path, AskFixtures.refusal(kind.stale))
    elsewhere.on(read, GrantFixtures.reply([kind.row(kind.refused)]))
    #expect(await send(elsewhere, kind).outcome == .changed)
    let gone = ScriptedServer()
    gone.on(kind.path, AskFixtures.refusal("Not found.", status: 404))
    gone.on(read, GrantFixtures.reply([]))
    #expect(await send(gone, kind).outcome == .changed)
  }

  @Test(arguments: TrustKind.allCases) func anExpiredCardIsExpiredAndARefusalShowsTheServersWords(_ kind: TrustKind) async {
    let expired = ScriptedServer()
    expired.on(kind.path, AskFixtures.refusal(kind.stale))
    expired.on(read, GrantFixtures.reply([kind.row("expired")]))
    #expect(await send(expired, kind).outcome == .expired)
    let refused = ScriptedServer()
    refused.on(kind.path, AskFixtures.refusal("This grant is no longer offered."))
    refused.on(read, GrantFixtures.reply([kind.row()]))
    let result = await send(refused, kind)
    #expect(result.outcome == .failed && result.message == "This grant is no longer offered.")
    let signedOut = ScriptedServer()
    signedOut.on(kind.path, ScriptedServer.error(401, "auth_required"))
    #expect(await send(signedOut, kind).outcome == .signedOut)
    let offline = ScriptedServer()
    offline.on(kind.path, .failure(.offline))
    #expect(await send(offline, kind).outcome == .failed)
    #expect(signedOut.requests(read).isEmpty && offline.requests(read).isEmpty)
  }

  @Test func aGrantIsNotBelievedUnlessTheServerMadeThisOne() async {
    let now = GrantFixtures.now
    let others: [[String: Any]] = [[:], GrantFixtures.grantMade(now + 90 * GrantFixtures.day), GrantFixtures.grantMade(nil),
                                   ["granted": true, "grantedExpiresAt": now + TrustKind.month, "capabilityIds": [String]()]]
    for made in others {
      let server = ScriptedServer()
      let row = GrantFixtures.shell(status: "approved", granted: made)
      server.on(TrustKind.grant.path, AskFixtures.receipt(row))
      server.on(read, GrantFixtures.reply([row]))
      #expect(await send(server, .grant).outcome == .changed, "\(made)")
    }
    let publicRead = GrantFixtures.offer(["dataClass": "public", "expiries": ["30d", "none"]])
    let server = ScriptedServer()
    server.on(TrustKind.grant.path, AskFixtures.receipt(GrantFixtures.shell(offer: publicRead, status: "approved", granted: GrantFixtures.grantMade(nil))))
    let standing = await GrantFixtures.send(server, GrantFixtures.shell(offer: publicRead), .grant(GrantChoice(expiry: .untilRevoked, scope: .bot)))
    #expect(standing.outcome == .settled)
  }

  @Test func aGoalApprovedWithOtherTermsIsNotThisAnswer() async {
    let server = ScriptedServer()
    let other = GrantFixtures.goal(days: 30, spend: 20_000_000, status: "applied", changes: ["granted": true, "capabilityIds": [String]()])
    server.on(TrustKind.goal.path, AskFixtures.receipt(other))
    server.on(read, GrantFixtures.reply([other]))
    #expect(await send(server, .goal).outcome == .changed)
  }

  @Test func undoIsReadBackFromTheLiveGrants() async {
    let path = "POST /api/v1/trust/capabilities/cap-1/revoke"
    for (trust, outcome) in [(ScriptedServer.ok(#"{"capabilities":[{"id":"cap-2"}]}"#), ApprovalAnswerer.Outcome.settled), (ScriptedServer.ok(#"{"capabilities":[{"id":"cap-1"}]}"#), .failed),
                             (.failure(.unreachable), .unknown), (ScriptedServer.ok(#"{"capabilities":"none"}"#), .unknown)] {
      let server = ScriptedServer()
      server.on(path, .failure(.unreachable))
      server.on("GET /api/v1/trust", trust)
      #expect(await GrantFixtures.answerer(server).undo(capabilityIds: ["cap-1"], profile: CardFixtures.profile, cookie: "tok") == outcome)
      #expect(server.requests(path).count == 1)
    }
  }
}

@MainActor @Suite struct TrustStoreTests {
  private let read = "GET /api/v1/workspace"

  @Test(arguments: TrustKind.allCases) func nothingSettlesBeforeTheServerAnswersAndASecondPressSendsNothing(_ kind: TrustKind) async throws {
    let server = ScriptedServer()
    server.on(read, GrantFixtures.reply([kind.row()]), GrantFixtures.reply([kind.row(kind.accepted)]))
    server.hold(kind.path)
    server.on(kind.path, AskFixtures.receipt(kind.row(kind.accepted)))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    let pressed = Task { await store.answer(card, kind.yes, secret: kind.secret) }
    await server.waitForHeld()
    #expect(store.activity(for: card.id).busy == .answering(kind.yes) && store.pending.count == 1 && store.settledHere.isEmpty)
    await store.answer(card, kind.yes, secret: kind.secret)
    server.release()
    await pressed.value
    #expect(store.pending.isEmpty && server.sent.filter { $0.httpMethod == "POST" }.count == 1)
  }

  @Test(arguments: TrustKind.allCases) func aCardThatMovedOnTheDeviceIsRefusedBeforeAnythingIsSent(_ kind: TrustKind) async throws {
    let server = ScriptedServer()
    var revised = kind.row()
    revised["revision"] = 99
    let moved = kind == .credential || kind == .vault ? kind.row(fingerprint: "other") : revised
    server.on(read, GrantFixtures.reply([kind.row()]), GrantFixtures.reply([moved]))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let opened = try #require(store.pending.first)
    await store.refresh()
    await store.answer(opened, kind.yes, secret: kind.secret)
    #expect(store.activity(for: opened.id).notice == .changed)
    #expect(server.sent.allSatisfy { $0.httpMethod == "GET" })
  }

  @Test func aWiderOfferUnderTheSameFingerprintIsRefused() async throws {
    let server = ScriptedServer()
    let wider = GrantFixtures.offer(scope: ["hosts": ["api.example.com", "evil.example.net"], "methods": ["GET", "HEAD"]])
    server.on(read, GrantFixtures.reply([GrantFixtures.shell()]), GrantFixtures.reply([GrantFixtures.shell(offer: wider)]))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let opened = try #require(store.pending.first)
    await store.refresh()
    await store.answer(opened, .grant(GrantChoice(expiry: .days30, scope: .bot)))
    #expect(store.activity(for: opened.id).notice == .changed && server.sent.allSatisfy { $0.httpMethod == "GET" })
  }

  @Test func anExpiryTheServerDidNotOfferALateGrantAndACardWithoutAnOfferSendNothing() async throws {
    for (row, notice) in [(GrantFixtures.shell(), CardNotice.failed), (GrantFixtures.shell(deadline: 1_700_000_000_000), .expired), (GrantFixtures.shell(offer: nil), .failed)] {
      let server = ScriptedServer()
      server.on(read, GrantFixtures.reply([row]))
      let store = GrantFixtures.store(server)
      await store.refresh()
      let card = try #require(store.pending.first)
      await store.answer(card, .grant(GrantChoice(expiry: notice == .failed ? .untilRevoked : .days30, scope: .bot)))
      #expect(store.activity(for: card.id).notice == notice && server.sent.allSatisfy { $0.httpMethod == "GET" })
    }
  }

  @Test func anAnswerOfTheWrongKindSendsNothing() async throws {
    for kind in TrustKind.allCases {
      for other in TrustKind.allCases where other.yes != kind.yes && other != kind {
        let server = ScriptedServer()
        server.on(read, GrantFixtures.reply([kind.row()]))
        let store = GrantFixtures.store(server)
        await store.refresh()
        let card = try #require(store.pending.first)
        await store.answer(card, other.yes, secret: other.secret)
        #expect(server.sent.allSatisfy { $0.httpMethod == "GET" }, "\(other) on \(kind)")
      }
    }
  }

  @Test(arguments: TrustKind.allCases) func heldAndSignedOutSendNothing(_ kind: TrustKind) async throws {
    let server = ScriptedServer()
    server.on(read, GrantFixtures.reply([kind.row()]))
    var current = true
    var held = true
    let store = GrantFixtures.store(server, current: { current }, held: { held })
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, kind.yes, secret: kind.secret)
    held = false
    current = false
    await store.answer(card, kind.yes, secret: kind.secret)
    #expect(server.sent.allSatisfy { $0.httpMethod == "GET" })
  }

  @Test(arguments: TrustKind.allCases) func checkAgainOnlyReadsAndOnlyASuccessfulReadFreesTheCard(_ kind: TrustKind) async throws {
    let server = ScriptedServer()
    let waiting = GrantFixtures.reply([kind.row()])
    server.on(read, waiting, .failure(.unreachable), .failure(.unreachable), .failure(.unreachable), waiting)
    server.on(kind.path, .failure(.unreachable))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, kind.yes, secret: kind.secret)
    #expect(store.activity(for: card.id).notice == .unknown)
    await store.answer(card, kind.yes, secret: kind.secret)
    await store.checkAgain(card)
    #expect(store.activity(for: card.id).notice == .unknown)
    await store.checkAgain(card)
    #expect(store.activity(for: card.id).notice == nil && server.requests(kind.path).count == 1)
  }

  @Test func aRaiseThatMayHaveLandedIsReadBeforeItIsSentAgain() async throws {
    let server = ScriptedServer()
    let limit = GrantFixtures.goal(status: "applied", live: ["state": "limit"], changes: ["granted": true, "capabilityIds": [String]()])
    let path = "POST /api/v1/goals/w-1"
    server.on(read, GrantFixtures.reply([limit]), .failure(.unreachable), .failure(.unreachable), GrantFixtures.reply([limit]))
    server.on(path, .failure(.unreachable))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let card = try #require(store.cards.first)
    await store.act(.raise, on: card)
    #expect(store.activity(for: card.id).notice == .unknown)
    await store.act(.raise, on: card)
    #expect(store.activity(for: card.id).notice == nil && server.requests(path).count == 1)
    await store.act(.raise, on: card)
    #expect(server.requests(path).count == 2, "After a read, the person may press it again.")
  }

  @Test func undoOfAPlanLeavesTheTookBackLine() async throws {
    let server = ScriptedServer()
    let after = GrantFixtures.task(status: "applied", changes: ["granted": true, "capabilityIds": ["cap-1"], "live": false])
    server.on(read, GrantFixtures.reply([TrustKind.task.row("applied")]), GrantFixtures.reply([after]))
    server.on("POST /api/v1/trust/capabilities/cap-1/revoke", ScriptedServer.ok(#"{"capabilities":[]}"#))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let card = try #require(store.cards.first)
    await store.undo(card, bot: "PA", zone: .gmt)
    #expect(store.activity(for: card.id).undone && store.card(card.id)?.record(bot: "PA", zone: .gmt)?.text.hasPrefix("You took back what PA could do") == true)
  }
}
