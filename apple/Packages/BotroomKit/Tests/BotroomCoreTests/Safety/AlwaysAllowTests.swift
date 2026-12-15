import Foundation
import Testing
@testable import BotroomCore

@Suite struct AlwaysAllowTests {
  private let path = "POST /api/v1/policy-cards/g1/decision", read = "GET /api/v1/workspace"
  private static let command = "curl https://api.example.com/rates"
  private static var rule: [String: Any] { ["scope": "bot", "botId": "pa", "action": "computer_run", "decision": "allow", "command": command, "exact": true] }

  private func row(_ rule: [String: Any]? = Self.rule, offer: [String: Any]? = nil, status: String = "pending", changes: [String: Any?] = [:], fingerprint: String = "fg") -> [String: Any] {
    GrantFixtures.shell(offer: offer, status: status, fingerprint: fingerprint, changes: ["rememberRule": rule].merging(changes) { $1 })
  }

  private func data(_ row: [String: Any], owner: Bool = true) -> Data { CardFixtures.workspace(policy: [row], owner: owner, extra: ["bots": GrantFixtures.bots, "chats": GrantFixtures.chats, "jobs": GrantFixtures.jobs]) }
  private func card(_ row: [String: Any], owner: Bool = true) -> DecisionCard { DecisionCardSet.decode(data(row, owner: owner))!.cards[0] }

  private func send(_ server: ScriptedServer, _ row: [String: Any]) async -> AskResult {
    await GrantFixtures.answerer(server).answer(ask: card(row), .alwaysAllow, chatId: "c1", profile: CardFixtures.profile, cookie: "tok")
  }

  @Test func theControlShowsEveryBoundOfTheExactRule() throws {
    let exact = try #require(card(row()).alwaysAllow)
    #expect(exact.label("PA") == "Always allow this exact command for PA")
    #expect(exact.command == Self.command && exact.rows.map(\.words) == ["PA", "Every computer with Full access", "Until you remove it in Settings → Safety"])
  }

  @Test func onlyTheWorkspaceOwnerWithTheirOwnComputerIsOfferedIt() {
    #expect(card(row(), owner: false).alwaysAllow == nil)
    #expect(card(row(changes: ["computer": ["id": "w9", "name": "Other"], "input": ["kind": "shell", "command": Self.command, "workerId": "w9"]])).alwaysAllow == nil)
    #expect(card(row(offer: GrantFixtures.offer())).alwaysAllow == nil)
    #expect(card(row(nil)).alwaysAllow == nil && card(row(status: "approved")).alwaysAllow == nil)
  }

  @Test func aRuleWiderThanTheExactCommandHandsOff() {
    let wider: [[String: Any]] = [
      ["exact": false], ["scope": "global"], ["botId": "dev"], ["command": "curl"], ["decision": "ask"], ["action": "shell"], ["program": "curl"], ["hosts": ["api.example.com"]], ["command": "*"],
    ].map { Self.rule.merging($0) { $1 } }
    for rule in wider {
      let found = card(row(rule))
      guard case .handOff = found.content else { Issue.record("Expected a hand-off for \(rule)"); continue }
      #expect(found.alwaysAllow == nil)
    }
    var missing = Self.rule
    missing["exact"] = nil
    guard case .handOff = card(row(missing)).content else { Issue.record("Expected a hand-off with no exact mark"); return }
    let long = "echo " + String(repeating: "a", count: 500), lines = "echo a\necho b"
    for command in [long, lines] {
      let found = card(row(Self.rule.merging(["command": command]) { $1 }, changes: ["input": ["kind": "shell", "command": command, "workerId": "w1"]]))
      #expect(found.alwaysAllow == nil)
    }
  }

  @Test func itSendsTheFingerprintAndRememberAndNoRule() async throws {
    let server = ScriptedServer()
    server.on(path, AskFixtures.receipt(row(status: "approved", changes: ["remembered": true])))
    #expect(await send(server, row()).outcome == .settled)
    let body = server.json(server.sent[0])
    #expect(Set(body.keys) == ["fingerprint", "decision", "remember"] && body["fingerprint"] as? String == "fg" && body["decision"] as? String == "allow" && body["remember"] as? Bool == true)
  }

  @Test func aLostReplyCountsOnlyWhenTheRuleWasSaved() async {
    func outcome(_ after: [String: Any]) async -> AskResult {
      let server = ScriptedServer()
      server.on(path, .failure(.unreachable))
      server.on(read, .result(HTTPResult(status: 200, headers: [:], body: data(after))))
      let result = await send(server, row())
      #expect(server.requests(path).count == 1)
      return result
    }
    #expect(await outcome(row(status: "approved", changes: ["remembered": true])).outcome == .settled)
    #expect(await outcome(row(status: "approved")).outcome == .changed, "A run once elsewhere is not a saved rule.")
    #expect(await outcome(row()).outcome == .failed)
    #expect(await outcome(row(fingerprint: "other")).outcome == .changed)
  }

  @Test func aRefusalKeepsTheServersWords() async {
    let server = ScriptedServer()
    let words = "Only the workspace owner can save command rules."
    server.on(path, SafetyFixtures.refusal(words, status: 403, code: "operation_denied"))
    server.on(read, .result(HTTPResult(status: 200, headers: [:], body: data(row()))))
    let result = await send(server, row())
    #expect(result.outcome == .failed && result.message == words)
  }

  @MainActor @Test func aCardThatMovedOrTimedOutSendsNothing() async {
    for (held, notice) in [(row(fingerprint: "new"), CardNotice.changed), (row(Self.rule.merging(["botId": "pa"]) { $1 }, changes: ["review": ["reason": "new", "flagged": [String]()]]), .changed)] {
      let server = ScriptedServer()
      server.on(read, .result(HTTPResult(status: 200, headers: [:], body: data(held))))
      let store = GrantFixtures.store(server)
      await store.refresh()
      await store.answer(card(row()), .alwaysAllow)
      #expect(server.requests(path).isEmpty && store.activity(for: "policy-g1").notice == notice)
    }
    let late = ScriptedServer()
    let old = GrantFixtures.shell(offer: nil, deadline: GrantFixtures.now - 1000, changes: ["rememberRule": Self.rule])
    late.on(read, .result(HTTPResult(status: 200, headers: [:], body: data(old))))
    let store = GrantFixtures.store(late)
    await store.refresh()
    await store.answer(store.cards[0], .alwaysAllow)
    #expect(late.requests(path).isEmpty && store.activity(for: "policy-g1").notice == .expired)
  }

  @Test func aSavedRuleLeavesTheWebsLine() throws {
    let done = row(status: "approved", changes: ["remembered": true])
    let line = try #require(card(done).record(bot: "PA", zone: .gmt, locale: Locale(identifier: "en_GB")))
    #expect(line.text == "You always allowed: \(Self.command) · 22:13" && line.settings == "safety" && line.manage == "Manage in Settings → Safety" && !line.hasUndo)
    #expect(card(row(status: "approved")).record(bot: "PA", zone: .gmt) == nil)
  }
}
