import Foundation
@testable import BotroomCore

enum RecordWorld {
  static let workspace = "GET /api/v1/workspace"
  static let undo = "POST /api/v1/preferences/undo"
  static let remove = "POST /api/v1/about-you/entries/a1/remove"
  static let restore = "POST /api/v1/about-you/entries/a1/restore"
  static let created = 1_794_500_100_000.0

  static func saved(removed: Bool = false, forgotten: Bool = false, revision: Int = 3) -> [String: Any] {
    ["id": "a1", "text": "Has two children", "created": created, "revision": revision, "removed": removed, "forgotten": forgotten]
  }

  static func row(_ id: Int, _ setting: String, actor: String = "bot", before: String = "null", after: String, created: Double = created) -> [String: Any] {
    ["id": id, "setting": setting, "actor": actor, "beforeValue": before, "afterValue": after, "created": created]
  }

  static func body(saved: [[String: Any]] = [saved()], audit: [[String: Any]] = []) -> [String: Any] {
    ["policyCards": [], "approvals": [], "bots": [["id": "butler", "name": "ButlerBot"]], "chats": [["id": "c1", "botId": "butler"]], "settings": ["timezone": "Europe/London"],
     "models": [["provider": "openai", "id": "gpt-5.5", "name": "GPT-5.5"]], "aboutYou": ["used": true, "reason": NSNull(), "saved": saved], "preferenceAudit": audit]
  }

  static func page(saved: [[String: Any]] = [saved()], audit: [[String: Any]] = []) -> ScriptedServer.Reply {
    let data = try! JSONSerialization.data(withJSONObject: ["data": body(saved: saved, audit: audit), "meta": ["requestId": "r", "contractVersion": "1"]])
    return .result(HTTPResult(status: 200, headers: [:], body: data))
  }

  static func refused(_ words: String, status: Int = 400, code: String = "invalid_input") -> ScriptedServer.Reply {
    .result(HTTPResult(status: status, headers: [:], body: Data(#"{"error":{"code":"\#(code)","message":"\#(words)","retryable":false,"requestId":"r"}}"#.utf8)))
  }

  static let done = ScriptedServer.Reply.result(HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8)))

  static func audit(_ rows: [[String: Any]]) -> PreferenceAudit { PreferenceAudit(body(audit: rows)) }
}

@MainActor final class RecordDesk {
  var current = true
  var held = false
  var ended = false

  func cards(_ server: ScriptedServer) -> DecisionCardStore {
    DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: NotificationsClient(http: server),
                      isCurrent: { self.current }, isHeld: { self.held }, onSignedOut: { self.ended = true })
  }
}
