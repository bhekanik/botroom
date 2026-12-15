import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct PolicyStoreTests {
  private typealias F = SafetyFixtures
  private let filePath = "POST /api/v1/computers/w1/access-grants/revoke"
  private let fields = ["workspaceId", "path", "pathPrefix"]
  private let stale = "Policy revision changed. Refresh before editing."

  private func opened(_ server: ScriptedServer, _ reads: ScriptedServer.Reply...) async -> PolicyStore {
    for read in reads { server.on(F.workspacePath, read) }
    let store = F.policyStore(server)
    await store.refresh()
    return store
  }

  private func draft(_ change: (inout RuleDraft) -> Void = { _ in }) -> RuleDraft {
    var draft = RuleDraft()
    draft.botId = "pa"
    draft.workspaceId = " household "
    draft.path = "docs/report.txt"
    change(&draft)
    return draft
  }

  private let saved: [String: Any] = ["scope": "bot", "botId": "pa", "action": "file_write", "decision": "ask", "workspaceId": "household", "path": "docs/report.txt"]

  @Test func everyChangeSendsTheRevisionThePersonSaw() async throws {
    let server = ScriptedServer()
    for path in [F.rulePath, "POST /api/v1/policy/rules/r1/revoke", "POST /api/v1/policy/auto-review"] { server.on(path, F.reply(F.policy(revision: 9))) }
    server.on(filePath, F.reply(["fileGrants": [Any]()]))
    let store = await opened(server, F.reply(F.workspace()))
    let value = try #require(store.value), rule = try #require(value.policy?.rules.first), grant = try #require(value.fileGrants.first)
    #expect(await store.set(.save(draft(), id: nil, fields: fields), revision: 7) == .done && store.savedRevision == 9)
    #expect(await store.set(.remove(rule), revision: 7) == .done)
    #expect(await store.set(.review(false), revision: 7) == .done)
    #expect(await store.set(.revokeFile(grant), revision: 7) == .done)
    let save = server.json(server.requests(F.rulePath)[0])
    #expect(save["rule"] as? [String: String] == saved as? [String: String] && save["expectedRevision"] as? Int == 7 && save["id"] == nil)
    #expect(server.json(server.requests("POST /api/v1/policy/rules/r1/revoke")[0]) as? [String: Int] == ["expectedRevision": 7])
    let review = server.json(server.requests("POST /api/v1/policy/auto-review")[0]), file = server.json(server.requests(filePath)[0])
    #expect(review["enabled"] as? Bool == false && review["expectedRevision"] as? Int == 7 && review.count == 2)
    #expect(file["botId"] as? String == "pa" && file["workspaceId"] as? String == "household" && file["action"] as? String == "file_read" && file["expectedRevision"] as? Int == 7 && file.count == 4)
  }

  @Test func aStaleRevisionIsRefusedWithTheServersWords() async throws {
    let server = ScriptedServer()
    server.on(F.rulePath, F.refusal(stale))
    let store = await opened(server, F.reply(F.workspace()), F.reply(F.workspace(F.policy(revision: 8))))
    #expect(await store.set(.save(draft(), id: nil, fields: fields), revision: 7) == .refused(stale))
    #expect(store.value?.policy?.revision == 8 && store.problem(for: .rule(nil)) == stale && store.savedRevision == nil)
    let same = ScriptedServer()
    same.on("POST /api/v1/policy/rules/r1/revoke", F.refusal(stale))
    let gone = await opened(same, F.reply(F.workspace()), F.reply(F.workspace(F.policy([], revision: 8))))
    let rule = try #require(gone.value?.policy?.rules.first)
    #expect(await gone.set(.remove(rule), revision: 7) == .refused(stale), "A refused change is never reported as made.")
  }

  @Test func aLostChangeIsReadBackAndNeverSentAgain() async throws {
    let server = ScriptedServer()
    server.on(F.rulePath, F.lost)
    let store = await opened(server, F.reply(F.workspace()), F.reply(F.workspace(F.policy([F.rule(), F.rule("new", saved)], revision: 8))))
    #expect(await store.set(.save(draft(), id: nil, fields: fields), revision: 7) == .done)
    #expect(server.requests(F.rulePath).count == 1)
    let missed = ScriptedServer()
    missed.on(F.rulePath, F.lost)
    let kept = await opened(missed, F.reply(F.workspace()), F.reply(F.workspace(F.policy([F.rule(), F.rule("other", saved.merging(["decision": "allow"]) { $1 })], revision: 8))))
    #expect(await kept.set(.save(draft(), id: nil, fields: fields), revision: 7) == .refused(PreferenceRequest.unreachable), "Another rule is not this one.")
    let file = ScriptedServer()
    file.on(filePath, F.refusal("No.", status: 503, code: "unavailable"))
    let taken = await opened(file, F.reply(F.workspace()), F.reply(F.workspace(changes: ["access": ["fileGrants": [Any]()]])))
    let grant = try #require(taken.value?.fileGrants.first)
    #expect(await taken.set(.revokeFile(grant), revision: 7) == .done && file.requests(filePath).count == 1)
  }

  @Test func aLostChangeThatCannotBeReadHoldsEveryChange() async throws {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy/auto-review", F.lost)
    let store = await opened(server, F.reply(F.workspace()), F.lost, F.lost, F.reply(F.workspace(F.policy(revision: 8, review: false))))
    #expect(await store.set(.review(false), revision: 7) == .refused(PolicyStore.unconfirmed) && !store.canChange)
    #expect(await store.set(.review(false), revision: 7) != .done)
    #expect(await store.set(.review(false), revision: 7) == .done)
    #expect(server.requests("POST /api/v1/policy/auto-review").count == 1 && !store.reviewOn)
  }

  @Test func theOwnerRulesAreTheServersAndTheAppOffersNoMore() async throws {
    let command = F.rule("c", ["scope": "bot", "botId": "pa", "action": "computer_run", "decision": "allow", "command": "git status", "exact": true])
    let hosts = F.rule("h", ["scope": "bot", "botId": "pa", "action": "computer_run", "decision": "allow", "hosts": ["a.example.com"], "methods": ["GET"], "account": "me"])
    let rules = [F.rule(), command, hosts]
    let owner = try #require(SafetyWorkspace.decode(bytes(F.workspace(F.policy(rules))))), member = try #require(SafetyWorkspace.decode(bytes(F.workspace(F.policy(rules), owner: false))))
    #expect(owner.policy!.rules.map(owner.canChange) == [true, true, true] && member.policy!.rules.map(member.canChange) == [true, false, true])
    #expect(owner.policy!.rules.map(owner.canEdit) == [true, false, false])
    #expect(member.canManage("pa") && !member.canManage("dev") && owner.canManage("dev") && member.ownerOnly("dev") == "Only Sam can change this." && member.grantable.map(\.id) == ["pa"])
    let server = ScriptedServer()
    let denied = "Only the workspace owner can change auto-review."
    server.on("POST /api/v1/policy/auto-review", F.refusal(denied, status: 403, code: "operation_denied"))
    let store = await opened(server, F.reply(F.workspace(owner: false)))
    #expect(await store.set(.review(false), revision: 7) == .refused(denied) && store.reviewOn)
  }

  @Test func anEditNeverDropsALimitTheFormCannotShow() throws {
    let kept: [[String: Any]] = [
      ["scope": "global", "action": "file_write", "decision": "allow", "workspaceId": "household", "pathPrefix": "tax", "only": "weekdays"],
      ["scope": "global", "action": "unknown_action", "decision": "allow", "workspaceId": "household"], ["scope": "global", "action": "web_read", "decision": "allow", "workspaceId": "household"],
      ["scope": "global", "action": "web_read", "decision": "allow", "program": "git"], ["scope": "global", "action": "web_read", "decision": "maybe"], ["scope": "bot", "botId": "gone", "action": "web_read", "decision": "deny"],
      ["scope": "global", "action": "web_read", "decision": "deny", "resource": ["a"]],
    ]
    let workspace = try #require(SafetyWorkspace.decode(bytes(F.workspace(F.policy(kept.enumerated().map { F.rule("r\($0)", $1) })))))
    #expect(workspace.policy?.rules.count == kept.count && workspace.policy!.rules.allSatisfy { !workspace.canEdit($0) })
    let rule = try #require(PolicySnapshot(F.policy())?.rules.first)
    #expect(RuleDraft(rule: rule).wire(fields) == RuleWire(scope: "bot", botId: "pa", action: "file_write", decision: "allow", workspaceId: "household", pathPrefix: "tax"))
    #expect(PolicySnapshot(F.policy([F.rule(), ["id": "x"]]))?.unreadable == 1)
  }

  @Test func theFormRefusesWildcardsAndACommandRuleWithNoPattern() {
    #expect(draft { $0.path = "docs/*" }.problem(fields) == "Wildcards are not supported.")
    #expect(draft { $0.resource = "*" }.problem(["resource"]) == "Wildcards are not supported." && draft { $0.path = "*" }.problem(["resource"]) == nil)
    var command = draft { $0.decision = "deny"; $0.pick("computer_run") }
    #expect(command.decision == "ask" && command.decisions == ["allow", "ask"] && command.problem([]) == "Enter a pattern first.")
    command.match = "  git push "
    #expect(command.problem([]) == nil && command.wire([]) == RuleWire(scope: "bot", botId: "pa", action: "computer_run", decision: "ask", command: "git push"))
  }

  @Test func rulesUseTheWebsWords() throws {
    func place(_ rule: [String: Any]) throws -> String { try #require(PolicyRule(F.rule("x", rule.merging(["scope": "global", "decision": "ask"]) { old, _ in old }))).place }
    #expect(try place(["action": "computer_run", "command": "git push"]) == "Command starts with “git push”")
    #expect(try place(["action": "computer_run", "command": "git status", "exact": true]) == "Exactly “git status”")
    #expect(try place(["action": "computer_run", "hosts": ["a.example.com"], "methods": ["GET", "HEAD"]]) == "HTTPS GET/HEAD · a.example.com")
    #expect(try place(["action": "computer_run"]) == "Every command" && place(["action": "web_read"]) == "Everywhere" && place(["action": "file_read", "workspaceId": "h", "pathPrefix": "a"]) == "h · a/…")
    let policy = try #require(PolicySnapshot(F.policy()))
    #expect(policy.catalog.map(\.name) == ["inspect", "file_write", "computer_run", "web_read"] && policy.catalog[1].label == "Change a file on a computer · default always ask")
    #expect(policy.rules[0].title == "Allow without asking · Change a file on a computer" && policy.rules[0].found(by: "HOUSE", botName: nil) && !policy.rules[0].found(by: "mail", botName: "PA"))
  }

  @Test func aTestReadsADecisionAndChangesNothing() async throws {
    let server = ScriptedServer()
    server.on("POST /api/v1/policy/test", F.reply(["decision": "ask", "reason": "Default Ask.", "revision": 7, "ruleId": NSNull()]))
    let store = await opened(server, F.reply(F.workspace()))
    let verdict = try await store.test(draft(), fields: fields).get()
    #expect(verdict == RuleVerdict(words: "Always ask: Default Ask.", detail: "Winning rule: default\nPolicy revision: 7"))
    let body = server.json(server.requests("POST /api/v1/policy/test")[0])
    #expect(body["botId"] as? String == "pa" && body["effect"] as? [String: String] == ["action": "file_write", "workspaceId": "household", "path": "docs/report.txt"])
  }

  @Test func signOutStopsAndAWorkspaceWithNoPolicySaysSo() async throws {
    var ended = false
    let server = ScriptedServer()
    server.on(F.workspacePath, F.reply(F.workspace(nil)), F.signedOut)
    let store = F.policyStore(server, signedOut: { ended = true })
    await store.refresh()
    #expect(store.value != nil && store.value?.policy == nil)
    await store.refresh()
    #expect(ended)
    store.suspend()
    #expect(await store.set(.review(false), revision: 7) != .done && server.sent.allSatisfy { $0.httpMethod != "POST" })
  }

  private func bytes(_ data: [String: Any]) -> Data {
    guard case .result(let result) = F.reply(data) else { return Data() }
    return result.body
  }

  @Test func savingANewRuleTracksSavedRuleIdFromServerOrDiff() async throws {
    let server = ScriptedServer()
    let withId = F.policy([F.rule(), F.rule("rule-42", saved)], revision: 9).merging(["savedRuleId": "rule-42"]) { $1 }
    server.on(F.rulePath, F.reply(withId))
    let store = await opened(server, F.reply(F.workspace()), F.reply(F.workspace(withId)))
    #expect(await store.set(.save(draft(), id: nil, fields: fields), revision: 7) == .done)
    #expect(store.savedRuleId == "rule-42")
    store.suspend()
    #expect(store.savedRuleId == nil)

    let lost = ScriptedServer()
    lost.on(F.rulePath, F.lost)
    let fallback = await opened(lost, F.reply(F.workspace()), F.reply(F.workspace(F.policy([F.rule(), F.rule("rule-diff", saved)], revision: 8))))
    #expect(await fallback.set(.save(draft(), id: nil, fields: fields), revision: 7) == .done)
    #expect(fallback.savedRuleId == "rule-diff")
  }

  @Test func lateSettledSaveRecomputesSavedRuleIdAndIgnoresConcurrentUnrelatedRules() async throws {
    let server = ScriptedServer()
    let firstPolicy = F.policy([F.rule(), F.rule("rule-1", saved)], revision: 8).merging(["savedRuleId": "rule-1"]) { $1 }
    let secondDraft = draft { $0.path = "docs/second.txt" }
    let secondSaved: [String: Any] = ["scope": "bot", "botId": "pa", "action": "file_write", "decision": "ask", "workspaceId": "household", "path": "docs/second.txt"]
    let concurrentRule = F.rule("rule-other", ["scope": "bot", "botId": "pa", "action": "net_read", "decision": "deny", "host": "example.com"])
    let afterSecond = F.policy([F.rule(), F.rule("rule-1", saved), concurrentRule, F.rule("rule-2", secondSaved)], revision: 9)
    server.on(F.rulePath, F.reply(firstPolicy), F.lost)
    let store = await opened(server, F.reply(F.workspace()), F.reply(F.workspace(firstPolicy)), F.lost, F.reply(F.workspace(afterSecond)))
    #expect(await store.set(.save(draft(), id: nil, fields: fields), revision: 7) == .done)
    #expect(store.savedRuleId == "rule-1")
    let unconfirmed = await store.set(.save(secondDraft, id: nil, fields: fields), revision: 8)
    #expect(unconfirmed != .done)
    #expect(store.savedRuleId == nil)
    #expect(await store.set(.save(secondDraft, id: nil, fields: fields), revision: 8) == .done)
    #expect(store.savedRuleId == "rule-2")
    #expect(store.savedRevision == 9)

    let concurrent = ScriptedServer()
    let onlyOther = F.policy([F.rule(), concurrentRule], revision: 8)
    concurrent.on(F.rulePath, F.reply(onlyOther))
    let otherStore = await opened(concurrent, F.reply(F.workspace()), F.reply(F.workspace(onlyOther)))
    #expect(await otherStore.set(.save(secondDraft, id: nil, fields: fields), revision: 7) == .done)
    #expect(otherStore.savedRuleId == nil)
  }
}
