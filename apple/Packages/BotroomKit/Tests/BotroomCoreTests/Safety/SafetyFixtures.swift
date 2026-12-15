import Foundation
@testable import BotroomCore

enum SafetyFixtures {
  static let address = try! BotroomAddress.parse("room.example.com")
  static let workspacePath = "GET /api/v1/workspace", trustPath = "GET /api/v1/trust", computersPath = "GET /api/v1/trust/computers", vaultPath = "GET /api/v1/vault"
  static let grantPath = "POST /api/v1/trust/capabilities", rulePath = "POST /api/v1/policy/rules", addPath = "POST /api/v1/vault/secrets"

  static func reply(_ data: [String: Any], status: Int = 200) -> ScriptedServer.Reply {
    let body = try! JSONSerialization.data(withJSONObject: ["data": data, "meta": ["requestId": "r", "contractVersion": "1"]])
    return .result(HTTPResult(status: status, headers: [:], body: body))
  }

  static func refusal(_ message: String, status: Int = 400, code: String = "invalid_input") -> ScriptedServer.Reply {
    .result(HTTPResult(status: status, headers: [:], body: Data(#"{"error":{"code":"\#(code)","message":"\#(message)"}}"#.utf8)))
  }

  static let lost = ScriptedServer.Reply.failure(.unreachable)
  static let signedOut = refusal("Sign in again.", status: 401, code: "auth_required")

  static func capability(_ id: String = "cap-1", bot: String = "pa", sink: String = "net.read", scope: [String: Any] = ["hosts": ["api.example.com"], "methods": ["GET", "HEAD"]],
                         data: String = "private", expires: Any = 1_900_000_000_000.0, changes: [String: Any] = [:]) -> [String: Any] {
    ["id": id, "account": "owner", "botId": bot, "sink": sink, "scope": scope, "dataClass": data, "createdAt": 1.0, "createdBy": "owner", "expiresAt": expires, "lastUsedAt": NSNull()]
      .merging(changes) { _, new in new }
  }

  static func trust(_ capabilities: [[String: Any]] = [capability()], changes: [String: Any] = [:]) -> [String: Any] {
    ["capabilities": capabilities, "audit": [Any](), "status": [Any](), "pageAudit": [Any](), "metrics": [String: Any]()].merging(changes) { _, new in new }
  }

  static func rule(_ id: String = "r1", _ rule: [String: Any] = ["scope": "bot", "botId": "pa", "action": "file_write", "decision": "allow", "workspaceId": "household", "pathPrefix": "tax"]) -> [String: Any] {
    ["id": id, "created": 1.0, "rule": rule]
  }

  static func policy(_ rules: [[String: Any]] = [rule()], revision: Int = 7, review: Bool = true) -> [String: Any] {
    ["revision": revision, "autoReview": review, "rules": rules, "audit": [Any](),
     "catalog": ["web_read": ["default": "allow", "fields": ["resource"]], "file_write": ["default": "ask", "fields": ["workspaceId", "path", "pathPrefix"]],
                 "computer_run": ["default": "allow", "fields": ["program", "command", "hostPath"]], "inspect": ["default": "allow", "fields": ["resource"]]]]
  }

  static func workspace(_ policy: [String: Any]? = policy(), owner: Bool = true, changes: [String: Any] = [:]) -> [String: Any] {
    var data: [String: Any] = ["viewer": ["owner": owner, "ownerName": "Alex"], "workers": [["id": "w1", "name": "Workbox", "revoked": 0, "access": "full"]],
                               "bots": [["id": "pa", "name": "PA", "access": ["mine": true, "owner": "Alex"]], ["id": "dev", "name": "DevBot", "access": ["mine": false, "owner": "Sam"]]],
                               "access": ["fileGrants": [["workerId": "w1", "botId": "pa", "workspaceId": "household", "action": "file_read"]]]]
    if let policy { data["policy"] = policy }
    return data.merging(changes) { _, new in new }
  }

  static func secret(_ name: String = "github_token", label: String = "GitHub token", bots: [String] = ["pa"], every: Bool = false, hosts: [String] = ["api.github.com"],
                     fields: [[String: Any]] = [["name": "value", "label": "GitHub token", "secret": true]]) -> [String: Any] {
    ["id": "s-\(name)", "name": name, "label": label, "purpose": "", "fields": fields, "use": ["hosts": hosts, "commands": [String]()], "botIds": bots, "botNames": bots.map { _ in "PA" },
     "allBots": every, "created": 1.0, "updated": 2.0, "lastUsed": NSNull(), "readable": true]
  }

  static func vault(_ secrets: [[String: Any]] = [secret()], audit: [[String: Any]] = []) -> [String: Any] {
    ["available": true, "bots": [["id": "pa", "name": "PA"]], "secrets": secrets, "audit": audit]
  }

  static func replaced(_ id: Int, _ name: String = "github_token") -> [String: Any] { ["id": id, "created": 1.0, "event": "replaced", "name": name, "detail": ""] }

  @MainActor static func trustStore(_ server: ScriptedServer, current: @escaping @MainActor () -> Bool = { true }, signedOut: @escaping @MainActor () -> Void = {}) -> TrustStore {
    TrustStore(address: address, cookie: "tok", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  @MainActor static func policyStore(_ server: ScriptedServer, current: @escaping @MainActor () -> Bool = { true }, signedOut: @escaping @MainActor () -> Void = {}) -> PolicyStore {
    PolicyStore(address: address, cookie: "tok", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  @MainActor static func vaultStore(_ server: ScriptedServer, current: @escaping @MainActor () -> Bool = { true }, signedOut: @escaping @MainActor () -> Void = {}) -> VaultStore {
    VaultStore(address: address, cookie: "tok", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  @MainActor static func draft(_ destination: String = "council.example.org", change: (inout CapabilityDraft) -> Void = { _ in }) -> CapabilityDraft {
    var draft = CapabilityDraft(botId: "pa")
    draft.destination = destination
    change(&draft)
    return draft
  }

  @MainActor static func values(_ fields: [CredentialAsk.Field]) -> SecretValues {
    let entry = SecretEntry()
    _ = entry.open()
    for field in fields { entry[field.name] = SecretFixtures.password }
    return entry.take(fields)
  }
}
