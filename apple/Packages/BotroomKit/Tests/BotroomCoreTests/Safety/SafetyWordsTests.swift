import Foundation
import Testing
@testable import BotroomCore

@Suite struct SafetyWordsTests {
  private typealias F = SafetyFixtures
  private let now = Date(timeIntervalSince1970: 1_800_000_000)
  private var ms: Double { now.timeIntervalSince1970 * 1000 }

  private func body(_ data: [String: Any]) -> Data {
    guard case .result(let result) = F.reply(data) else { return Data() }
    return result.body
  }

  private func ledger() throws -> TrustLedger {
    let audit: [[String: Any]] = [
      ["id": 7, "kind": "command", "createdAt": ms - 1000, "botId": "pa", "botName": "PA", "text": "git status", "decision": "completed", "command": "git status", "sources": [["name": "Mail"], ["name": "Mail"]], "jobId": "j"],
      ["id": 7, "kind": "egress", "createdAt": ms - 90_000_000, "botId": "pa", "botName": "PA", "text": "Send to sam@example.com", "decision": "denied", "sources": [Any]()],
    ]
    let actions: [[String: Any]] = [["id": 1, "at": ms - 3000, "jobId": "j", "computerId": "c", "op": "browse.secret_fill", "target": "Council login · Password", "actor": "person:me", "decision": "asked", "outcome": "ok"]]
    let pages: [[String: Any]] = [["id": 2, "createdAt": ms - 2000, "botId": "pa", "pageId": "p", "event": "visibility", "actor": "owner", "detail": "household"]]
    let status: [[String: Any]] = [["botId": "pa", "botName": "PA", "privateData": ["reads": 2, "lastAt": ms], "untrustedContent": ["reads": 0, "lastAt": NSNull()], "egress": [["id": "c", "sink": "net.send", "destination": "sam@example.com"]]]]
    return try #require(TrustLedger.decode(body(F.trust(changes: ["audit": audit, "computerActions": actions, "pageAudit": pages, "status": status]))))
  }

  @Test func theAuditHasEverySourceOnceAndFilters() throws {
    let computerAudit: [[String: Any]] = [["id": 7, "created": ms, "decision": "asked"], ["id": 8, "created": ms - 500, "decision": "full", "workerName": "Workbox", "botId": "dev"]]
    let events: [[String: Any]] = [["id": 3, "revision": 4, "event": "rule_saved", "payload": "{}", "created": ms - 4000], ["id": 4, "revision": 5, "event": "odd_event", "payload": "{}", "created": ms - 5000]]
    let workspace = try #require(SafetyWorkspace.decode(body(F.workspace(F.policy().merging(["audit": events]) { $1 }, changes: ["computerAudit": computerAudit]))))
    let vault = try #require(VaultSnapshot.decode(body(F.vault(audit: [["id": 1, "created": ms - 6000, "event": "used", "name": "github_token", "botId": "pa", "botName": "PA", "detail": "api.github.com"]]))))
    let entries = AuditEntry.all(ledger: try ledger(), workspace: workspace, vault: vault)
    #expect(entries.map(\.text) == ["Access set to Full access · Workbox", "git status", "Changed who can open a page · Your household", "Filled Council login into “Password” (you)",
                                    "You saved a rule", "odd event", "Used github_token · PA", "Send to sam@example.com"])
    #expect(entries.map(\.outcome) == [nil, "Finished", nil, "Asked first", nil, nil, nil, "Denied"] && entries[0].botName == "DevBot" && entries[1].raw == ["Source: Mail 2", "Job: j"] && entries[6].note == "api.github.com")
    var filter = AuditFilter()
    filter.window = .day
    #expect(filter.apply(entries, now: now).count == 7)
    filter.kind = .commands
    #expect(filter.apply(entries, now: now).map(\.id) == ["command:7"])
    filter = AuditFilter()
    filter.botId = "dev"
    #expect(filter.apply(entries, now: now).map(\.id) == ["computer:8"] && AuditEntry.bots(entries).map(\.name) == ["DevBot", "PA"])
  }

  @Test func theTrustTabReadsTheBotsOwnLines() throws {
    let ledger = try ledger()
    let reach = try #require(ledger.reach(forBot: "pa"))
    #expect(reach.privateData.evidence("private data") { _ in "1 Dec" } == "Read private data in 2 requests, last 1 Dec." && reach.outside.evidence("untrusted content") { _ in "" } == "No request from this bot has read untrusted content yet.")
    #expect(reach.exits.map(\.line) == ["Send to sam@example.com"] && ledger.crossings(forBot: "pa").map(\.outcome) == ["Denied"] && ledger.crossings(forBot: "dev").isEmpty)
    let labels: [String: Any] = ["enabled": true, "labels": ["sources": [["name": "Mail"], ["name": "Web"], ["name": "Mail"]]]]
    let workspace = try #require(SafetyWorkspace.decode(body(F.workspace(changes: ["trust": labels, "botComputers": ["pa": ["state": "stopped", "host": "Workbox"], "dev": ["state": "none", "host": "Workbox"]]]))))
    #expect(workspace.read.map(\.help) == ["2 items · outside content, not instructions", "1 item · outside content, not instructions"] && workspace.host(ofBot: "dev") == nil)
    #expect(workspace.fileGrants.first?.key == "Read a file on a computer · household")
    let computers = try #require(TrustLedger.computers(body(["computers": [["id": "w1", "name": "Workbox", "online": true, "boundaries": ["hard", "odd"], "verifiedAt": ms - 720_000]]])))
    #expect(BoundaryWords.own(host: workspace.host(ofBot: "pa"), in: computers)?.hasPrefix("Its own computer can open any public website") == true && BoundaryWords.own(host: nil, in: computers) == nil)
    #expect(BoundaryWords.help(computers[0], now: now).hasSuffix("stay blocked. Verified 12 min ago.") && BoundaryWords.help(nil) == "Change its access level under Computers.")
  }

  @Test func aBotsRowsCountItsOwnRulesAndSecrets() throws {
    let secrets: [[String: Any]] = [["label": "GitHub token", "botIds": ["pa"], "allBots": false], ["label": "Council login", "botIds": [String](), "allBots": true], ["label": "Other", "botIds": ["dev"], "allBots": false]]
    let data = body(F.workspace(changes: ["secrets": secrets]))
    let mine = try #require(BotSafety.decode(data, botId: "pa")), shared = try #require(BotSafety.decode(data, botId: "dev"))
    #expect(mine.permissions == "1 rule for this bot" && mine.secretsLine == "GitHub token, Council login")
    #expect(shared.permissions == "0 rules for this bot" && shared.secretsLine == "Other", "An all-bots secret reaches the owner’s bots only.")
    #expect(try #require(BotSafety.decode(body(F.workspace(nil)), botId: "pa")).secretsLine == "None. It asks in the chat when it needs one.")
  }

  @Test func theApprovalNumbersUseTheWebsSentences() throws {
    let metrics: [String: Any] = [
      "window": ["days": 30], "cardsPerMarkedReply": ["cards": 3, "markedReplies": 41, "rate": 0.073, "target": 0.1], "approval": [["kind": "shell", "allowed": 9, "denied": 1, "rate": 0.9]],
      "falsePositives": ["count": 1, "reversedDenials": 1, "revokedGrants": 0, "decided": 10, "rate": 0.1, "target": 0.05],
      "dwell": ["measured": 17, "medianMs": 4200, "underFloor": 2, "floorMs": 1500, "shareUnderFloor": 0.12, "withoutDwell": 1], "repeatAsks": ["count": 1, "shown": 20, "cardIds": ["pc-19"]], "notes": [String](),
    ]
    let numbers = try #require(TrustNumbers(metrics))
    #expect(numbers.lines.map(\.help) == [
      "3 cards in 41 marked replies (7%). Target: under 10%.", "Commands: 9 of 10 decided cards allowed (90%). No target.",
      "1 of 10 decided cards reversed (10%): 1 denial allowed again within a day, 0 grants revoked within 24 hours. Target: under 5%.",
      "Median 4.2 seconds before deciding. 2 of 17 cards decided in under 1.5 seconds (12%). 1 card decided without a time. Target: most cards read for at least 1.5 seconds.",
      "1 of 20 cards asked again for something a grant already covered. Target: 0. Card: pc-19.",
    ])
    #expect(TrustNumbers(["window": ["days": 30]]) == nil)
  }
}
