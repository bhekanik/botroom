import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct TrustLedgerStoreTests {
  private typealias F = SafetyFixtures
  private let revokePath = "POST /api/v1/trust/capabilities/cap-1/revoke"

  private func opened(_ server: ScriptedServer, _ reads: ScriptedServer.Reply...) async throws -> TrustStore {
    for read in reads { server.on(F.trustPath, read) }
    let store = F.trustStore(server)
    await store.refresh()
    return store
  }

  private func capability(_ store: TrustStore) throws -> Capability { try #require(store.value?.capabilities.first) }

  @Test func aRevokeIsSentOnceAndSaysWhatEnded() async throws {
    let server = ScriptedServer()
    server.on(revokePath, F.reply(["capabilities": [Any]()]))
    let store = try await opened(server, F.reply(F.trust()), F.reply(F.trust([])))
    #expect(await store.revoke(try capability(store)) == .done)
    #expect(store.notice == "Revoked · read from api.example.com" && store.value?.capabilities.isEmpty == true)
    #expect(server.requests(revokePath).count == 1 && server.json(server.requests(revokePath)[0]).isEmpty)
  }

  @Test func aLostRevokeIsReadBackAndNeverSentAgain() async throws {
    let landed = ScriptedServer()
    landed.on(revokePath, F.lost)
    let store = try await opened(landed, F.reply(F.trust()), F.reply(F.trust([])))
    #expect(await store.revoke(try capability(store)) == .done && landed.requests(revokePath).count == 1)

    let missed = ScriptedServer()
    missed.on(revokePath, F.lost)
    let kept = try await opened(missed, F.reply(F.trust()))
    let row = try capability(kept)
    #expect(await kept.revoke(row) == .refused(PreferenceRequest.unreachable))
    #expect(kept.value?.capabilities.count == 1 && kept.notice == nil)
  }

  @Test func aLostRevokeThatCannotBeReadHoldsEveryChangeAndTheNextPressReadsFirst() async throws {
    let server = ScriptedServer()
    server.on(revokePath, F.lost)
    let store = try await opened(server, F.reply(F.trust()), F.lost, F.reply(F.trust([])))
    let row = try capability(store)
    #expect(await store.revoke(row) == .refused(TrustStore.unconfirmed) && !store.canChange)
    #expect(await store.revoke(row) == .done)
    #expect(server.requests(revokePath).count == 1, "The second press read the grants and sent nothing.")
  }

  @Test func aRefusedRevokeKeepsTheGrantAndTheServersWords() async throws {
    let server = ScriptedServer()
    server.on(revokePath, F.refusal("Only this capability’s owner can revoke it.", status: 403, code: "operation_denied"))
    let store = try await opened(server, F.reply(F.trust()))
    #expect(await store.revoke(try capability(store)) == .refused("Only this capability’s owner can revoke it."))
    #expect(store.problem(for: .capability("cap-1")) != nil && store.notice == nil && store.canChange)
    let gone = ScriptedServer()
    gone.on(revokePath, F.refusal("Only this capability’s owner can revoke it.", status: 403))
    let hidden = try await opened(gone, F.reply(F.trust()), F.reply(F.trust([])))
    #expect(await hidden.revoke(try capability(hidden)) == .refused("Only this capability’s owner can revoke it."), "A refused change is never reported as made.")
  }

  @Test func addingSendsExactlyTheBoundsTheFormShows() async throws {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    func sent(_ draft: CapabilityDraft) async throws -> [String: Any] {
      let server = ScriptedServer()
      server.on(F.grantPath, F.lost)
      let store = try await opened(server, F.reply(F.trust([])))
      _ = await store.grant(draft, names: nil, now: now)
      return server.json(try #require(server.requests(F.grantPath).first))
    }
    let read = try await sent(F.draft(" API.Example.com "))
    #expect(Set(read.keys) == ["botId", "sink", "scope", "dataClass", "expiresAt"] && read["botId"] as? String == "pa" && read["sink"] as? String == "net.read" && read["dataClass"] as? String == "private")
    #expect(read["scope"] as? [String: [String]] == ["hosts": ["api.example.com"], "methods": ["GET", "HEAD"]])
    #expect(read["expiresAt"] as? Int == 1_800_000_000_000 + 90 * 86_400_000)
    let open = try await sent(F.draft { $0.readsPrivate = false; $0.picked = .untilRevoked })
    #expect(open["expiresAt"] is NSNull && open["dataClass"] as? String == "public")
    let mail = try await sent(F.draft("Sam@example.com") { $0.crossing = .send; $0.readsPrivate = false; $0.picked = .untilRevoked })
    #expect(mail["scope"] as? [String: [String]] == ["recipients": ["sam@example.com"]] && mail["dataClass"] as? String == "private")
    #expect(mail["expiresAt"] is NSNull)
    let post = try await sent(F.draft("forms.example.org") { $0.crossing = .send })
    #expect(post["scope"] as? [String: [String]] == ["hosts": ["forms.example.org"], "methods": ["POST"]])
    #expect(post["expiresAt"] as? Int == 1_800_000_000_000 + 30 * 86_400_000)
    #expect(try await sent(F.draft { $0.scope = .account })["botId"] as? String == "*")
  }

  @Test(arguments: ["*", "*.example.com", "example", "https://api.example.com", "api.example.com/path", "api.example.com, other.example.com", "api.example.com:443", "аpi.example.com", ""])
  func aWildcardOrAnythingThatIsNotOneExactDestinationIsNeverSent(_ destination: String) async throws {
    for crossing in CapabilityDraft.Crossing.allCases {
      let server = ScriptedServer()
      let store = try await opened(server, F.reply(F.trust([])))
      let draft = F.draft(destination) { $0.crossing = crossing }
      #expect(!draft.isValid)
      #expect(await store.grant(draft, names: nil) == .refused(crossing == .read ? "Enter one exact host name, like api.github.com." : "Enter one email address or one exact host name."))
      #expect(server.requests(F.grantPath).isEmpty)
    }
  }

  @Test func everyGrantMayLastUntilItIsRevokedAndKeepsItsOwnDefault() {
    for readsPrivate in [true, false] {
      for (crossing, usual) in [(CapabilityDraft.Crossing.read, GrantExpiry.days90), (.send, .days30)] {
        var draft = F.draft { $0.readsPrivate = readsPrivate; $0.crossing = crossing }
        #expect(draft.expiries == [.days30, .days90, .untilRevoked] && draft.expiry == usual)
        draft.picked = .untilRevoked
        #expect(draft.expiry == .untilRevoked)
      }
    }
  }

  private func made(_ draft: CapabilityDraft, _ id: String, now: Date, changes: [String: Any] = [:]) -> [String: Any] {
    let grant = draft.grant(now: now)!
    return F.capability(id, bot: grant.botId, sink: grant.sink, scope: ["hosts": grant.hosts, "methods": grant.methods], data: grant.dataClass, expires: grant.expiresAt ?? NSNull(), changes: changes)
  }

  @Test func aLostGrantCountsOnlyWhenTheServerShowsThisOne() async throws {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let draft = F.draft()
    func outcome(_ row: [String: Any]) async throws -> ChangeOutcome {
      let server = ScriptedServer()
      server.on(F.grantPath, F.lost)
      let store = try await opened(server, F.reply(F.trust()), F.reply(F.trust([F.capability(), row])))
      let outcome = await store.grant(draft, names: nil, now: now)
      #expect(server.requests(F.grantPath).count == 1)
      return outcome
    }
    #expect(try await outcome(made(draft, "new", now: now)) == .done)
    let others: [[String: Any]] = [
      made(draft, "new", now: now, changes: ["expiresAt": 1_900_000_000_000.0]), made(draft, "new", now: now, changes: ["botId": "*"]), made(draft, "new", now: now, changes: ["dataClass": "public"]),
      made(draft, "new", now: now, changes: ["scope": ["hosts": ["council.example.org"], "methods": ["GET", "HEAD"], "allowQuery": true]]),
      made(draft, "new", now: now, changes: ["scope": ["hosts": ["council.example.org"], "methods": ["GET", "HEAD"], "everything": true]]),
    ]
    for other in others { #expect(try await outcome(other) == .refused(PreferenceRequest.unreachable)) }
  }

  @Test func aGrantTheServerAlreadyHadIsNotReportedAsTheOneChosen() async throws {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let draft = F.draft()
    let held = made(draft, "old", now: now, changes: ["expiresAt": 1_900_000_000_000.0])
    let server = ScriptedServer()
    server.on(F.grantPath, F.reply(["capability": held], status: 201))
    let store = try await opened(server, F.reply(F.trust([held])))
    guard case .refused(let words) = await store.grant(draft, names: nil, now: now) else { Issue.record("An older grant is not the one chosen."); return }
    #expect(words.hasPrefix("This bot already has this grant.") && words.hasSuffix("Nothing changed."))
    let fresh = ScriptedServer()
    fresh.on(F.grantPath, F.reply(["capability": made(draft, "new", now: now)], status: 201))
    let other = try await opened(fresh, F.reply(F.trust([])))
    #expect(await other.grant(draft, names: nil, now: now) == .done)
  }

  @Test func anEndedSessionSendsNothingAndSignsOut() async throws {
    var current = true, ended = false
    let server = ScriptedServer()
    server.on(F.trustPath, F.reply(F.trust()))
    server.on(revokePath, F.signedOut)
    let store = F.trustStore(server, current: { current }, signedOut: { ended = true })
    await store.refresh()
    let row = try capability(store)
    #expect(await store.revoke(row) == .dropped && ended)
    current = false
    #expect(await store.revoke(row) != .done && server.requests(revokePath).count == 1)
    store.suspend()
    #expect(!store.canChange && store.notice == nil)
  }

  @Test func aCapabilityShowsEveryBoundAndAnUnknownOneIsMarked() throws {
    let send = try #require(Capability(F.capability(sink: "net.send", scope: ["recipients": ["sam@example.com"], "hosts": ["forms.example.org"], "methods": ["POST"], "pathPrefix": "/a", "maxBytes": 65_536, "tools": ["home"], "workItem": "run"],
                                                    changes: ["words": "control lights"])))
    #expect(send.verb == "Control lights at" && send.to == "sam@example.com, forms.example.org" && send.name == "control lights at sam@example.com, forms.example.org")
    #expect(send.limits == ["POST", "/a", "Tool home", "At most 65,536 bytes", "For one task"] && send.isDescribed)
    let read = try #require(Capability(F.capability(scope: ["hosts": ["a.example.com"], "methods": ["GET"], "address": "https://a.example.com/x", "allowQuery": true], expires: NSNull())))
    #expect(read.limits == ["GET", "Only https://a.example.com/x", "Any query is allowed"] && read.lasts { _ in "" } == "Until you revoke it" && read.lastUsed() == "Not used yet")
    for scope: [String: Any] in [["hosts": ["a.example.com"], "region": "uk"], ["hosts": "all"], ["hosts": [String]()], ["hosts": ["a.example.com"], "maxBytes": "lots"], ["hosts": ["a\u{202E}.example.com"]]] {
      #expect(try #require(Capability(F.capability(scope: scope))).isDescribed == false)
    }
    #expect(try #require(Capability(F.capability(data: "secret"))).isDescribed == false)
    #expect(try #require(TrustLedger.decode(body(F.trust([F.capability(), ["id": 3]])))).unreadable == 1)
  }

  @Test func anUndoOfAStandingActionIsReadBack() async throws {
    func row(_ undone: Any) -> [String: Any] { ["id": "st", "watchId": "w", "botId": "pa", "tool": "t", "words": "Labelled 3 emails", "undoable": undone is NSNull, "undoneAt": undone, "created": 1.0] }
    let server = ScriptedServer()
    server.on("POST /api/v1/standing-actions/st/undo", F.lost)
    let store = try await opened(server, F.reply(F.trust([], changes: ["standing": [row(NSNull())]])), F.reply(F.trust([], changes: ["standing": [row(5.0)]])))
    #expect(AuditEntry.all(ledger: store.value, workspace: nil, vault: nil).first?.undoId == "st")
    #expect(await store.undo("st") == .done)
    let after = try #require(AuditEntry.all(ledger: store.value, workspace: nil, vault: nil).first)
    #expect(after.outcome == "Undone" && after.undoId == nil)
  }

  private func body(_ data: [String: Any]) -> Data {
    guard case .result(let result) = F.reply(data) else { return Data() }
    return result.body
  }

  @Test func capabilityDraftAllowsAccountScopeWithNoBotAndExplainsMissingBot() {
    var draft = CapabilityDraft(botId: "")
    draft.destination = "api.github.com"
    #expect(!draft.isValid)
    #expect(draft.problem == "Create a bot first, or grant access to all your bots.")
    draft.scope = .account
    #expect(draft.isValid && draft.problem == nil)
    #expect(draft.grant()?.botId == Capability.allBots)
  }
}
