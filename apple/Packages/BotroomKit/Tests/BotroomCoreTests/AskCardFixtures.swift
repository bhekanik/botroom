import Foundation
@testable import BotroomCore

enum AskFixtures {
  static func question(status: String = "pending", step: Int = 0, revision: Int = 0, answers: [String] = [], delivery: String? = nil) -> [String: Any] {
    let questions: [[String: Any]] = [
      ["question": "Which council tax band?", "options": ["Band C", "Band D"]],
      ["question": "Which month?", "options": [String]()],
    ]
    var row: [String: Any] = ["id": "q1", "chatId": "c1", "fingerprint": "fq", "revision": revision, "step": step, "status": status, "created": 1_700_000_000_000,
                              "questions": questions, "answers": answers]
    if let delivery { row["delivery"] = delivery }
    if step < questions.count { row["question"] = questions[step] }
    return row
  }

  static func setting(status: String = "pending", current: String? = "Europe/London", suggested: String? = "Africa/Johannesburg", saved: String? = nil,
                      reminder: Bool = false, requested: Bool = false) -> [String: Any] {
    var row: [String: Any] = ["id": "s1", "chatId": "c1", "setting": "timezone", "status": status]
    row["currentTimezone"] = current
    row["suggestedTimezone"] = suggested
    row["timezone"] = saved
    if reminder { row["schedule"] = ["prompt": "Water the plants", "time": "08:00"] }
    if requested { row["reminderRequestId"] = "r1" }
    return row
  }

  static func schedule(status: String = "pending", spec: [String: Any] = ["type": "weekly", "days": [1, 2, 3, 4, 5], "time": "08:30", "timezone": "Europe/London"],
                       occurrences: [Double] = [1_700_000_000_000]) -> [String: Any] {
    ["id": "sp1", "chatId": "c1", "prompt": "Send me the day’s plan", "status": status, "spec": spec, "occurrences": occurrences]
  }

  static func change(status: String = "pending", canDecide: Bool = true, changes: [[String: Any]]? = nil) -> [String: Any] {
    let daily: [String: Any] = ["prompt": "Morning plan", "enabled": true, "spec": ["type": "daily", "time": "08:00", "timezone": "Europe/London"]]
    let later: [String: Any] = ["prompt": "Morning plan", "enabled": true, "spec": ["type": "daily", "time": "09:00", "timezone": "Europe/London"]]
    let listed: [[String: Any]] = changes ?? [
      ["scheduleId": "a", "action": "edit", "revision": 1, "before": daily, "after": later],
      ["scheduleId": "b", "action": "delete", "revision": 1, "before": daily, "after": NSNull()],
    ]
    return ["id": "sc1", "chatId": "c1", "botId": "pa", "status": status, "note": "You asked for later mornings.", "created": 1_700_000_000_000,
            "canDecide": canDecide, "changes": listed]
  }

  static func data(_ key: String, _ rows: [[String: Any]], schedules: [[String: Any]] = []) -> Data {
    CardFixtures.workspace(extra: [key: rows, "bots": [["id": "pa", "name": "PA"]], "settings": ["timezone": "Europe/London"], "schedules": schedules])
  }

  static func reply(_ key: String, _ rows: [[String: Any]]) -> ScriptedServer.Reply {
    .result(HTTPResult(status: 200, headers: [:], body: data(key, rows)))
  }

  static func card(_ key: String, _ row: [String: Any], schedules: [[String: Any]] = []) -> DecisionCard {
    DecisionCardSet.decode(data(key, [row], schedules: schedules))!.cards[0]
  }

  static func receipt(_ row: [String: Any]) -> ScriptedServer.Reply {
    let body = try! JSONSerialization.data(withJSONObject: ["data": row, "meta": ["requestId": "r", "contractVersion": "1"]])
    return .result(HTTPResult(status: 200, headers: [:], body: body))
  }

  static func refusal(_ message: String, status: Int = 400) -> ScriptedServer.Reply {
    let body = try! JSONSerialization.data(withJSONObject: ["error": ["code": "invalid_input", "message": message]])
    return .result(HTTPResult(status: status, headers: [:], body: body))
  }
}
