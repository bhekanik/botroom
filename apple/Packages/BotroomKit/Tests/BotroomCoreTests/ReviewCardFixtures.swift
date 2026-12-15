import Foundation
@testable import BotroomCore

enum ReviewFixtures {
  static let created: Double = 1_700_000_000_000

  static func version(_ name: String = "Council tax", body: String = "Read the bill.\nCheck the band.\n", files: [[String: Any]] = [["path": "bands.md", "text": "A to H"]]) -> [String: Any] {
    ["name": name, "description": "Use it when a council tax email arrives.", "body": body, "files": files]
  }

  static func skill(status: String = "pending", updates: [String: Any]? = nil, scope: [String: Any] = ["all": false, "bots": ["pa": true]], body: String = "Read the bill.\nCheck the band.\n") -> [String: Any] {
    var row = version(body: body)
    row.merge(["id": "sk1", "chatId": "c1", "botId": "pa", "account": "owner", "status": status, "scope": scope, "skillId": NSNull(), "created": created,
               "decided": NSNull(), "expiresAt": created + 1_209_600_000, "updates": updates ?? NSNull()]) { _, new in new }
    return row
  }

  static func policy(_ payload: [String: Any], status: String = "pending", fingerprint: String = "fr", revision: Int = 7) -> [String: Any] {
    ["id": "r1", "chatId": "c1", "created": created, "deadline": created + 600_000, "fingerprint": fingerprint, "revision": revision, "status": status, "payload": payload]
  }

  static var knowledge: [String: Any] { ["kind": "knowledge", "id": "n1", "expectedRevision": 2, "scope": "workspace-shared",
                                         "content": ["title": "Bins", "body": "Collected on Thursday."], "effect": ["action": "memory", "resource": "knowledge_share"]] }
  static var rule: [String: Any] { ["kind": "rule", "rule": ["scope": "global", "botId": "pa", "action": "file_write", "decision": "deny", "workspaceId": "w", "pathPrefix": "tax"]] }
  static var preference: [String: Any] { ["kind": "preference", "change": ["botId": "pa", "setting": "responsibility", "value": "Be brief.", "expectedRevision": 3],
                                          "effect": ["action": "preference", "resource": "responsibility"]] }

  static func sheet(more: Int = 2, preview: [String: Any]? = nil, extra: [String: Any] = [:]) -> [String: Any] {
    let shown: [String: Any] = preview ?? ["summary": "Create the spreadsheet “Bills” with a header and 2 rows", "done": "Created the spreadsheet “Bills”",
                                           "route": "Google (alex@mail.example) via gog on Workbox", "more": more,
                                           "changes": [["cell": "header · A", "before": "", "after": "Month"], ["cell": "row 1 · A", "before": "", "after": ""]]]
    var payload: [String: Any] = ["kind": "job", "jobId": "j9", "effect": ["action": "connector_write", "resource": "sheet_create"], "principals": ["pa"],
                                  "input": ["kind": "connector", "operation": "sheet_create", "account": "alex@mail.example", "workerId": "w1", "preview": shown,
                                            "params": ["spreadsheet": "1AbCdEfGhIjKlMnOpQrStUvWxYz"]]]
    payload.merge(extra) { _, new in new }
    return payload
  }

  static var task: [String: Any] { ["kind": "task", "intent": "Book the trip", "lines": [["sink": "net.send", "recipients": ["sam@example.com"], "origin": "named"]]] }
  static var goal: [String: Any] { ["kind": "task", "intent": "Find a flat", "lines": [], "goal": ["workItemId": "w", "title": "Find a flat", "doneWhen": "x", "endsInDays": 7, "spendLimitMicros": 5_000_000]] }

  static var bots: [[String: Any]] { [["id": "pa", "name": "PA"], ["id": "dev", "name": "DevBot"]] }

  static func data(_ rows: [[String: Any]], jobs: [[String: Any]] = []) -> Data {
    let skills = rows.filter { $0["payload"] == nil }
    return CardFixtures.workspace(policy: rows.filter { $0["payload"] != nil }, extra: ["skillProposals": skills, "bots": bots, "jobs": jobs])
  }

  static func reply(_ rows: [[String: Any]], jobs: [[String: Any]] = []) -> ScriptedServer.Reply {
    .result(HTTPResult(status: 200, headers: [:], body: data(rows, jobs: jobs)))
  }

  static func card(_ row: [String: Any], jobs: [[String: Any]] = []) -> DecisionCard { DecisionCardSet.decode(data([row], jobs: jobs))!.cards[0] }
}
