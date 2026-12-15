import Foundation
@testable import BotroomCore

enum CardFixtures {
  static let address = try! BotroomAddress.parse("cards.example.com")
  static let profile = ConnectionProfile(address: address, account: Account(id: "u1", name: "BK", email: "bk@example.com"))

  static func send(id: String = "p1", status: String = "pending", fingerprint: String = "fp-1", revision: Int = 3, outcome: String? = nil, created: Double = 1_700_000_000_000) -> [String: Any] {
    var payload: [String: Any] = [
      "kind": "tool", "tool": "gmail_send", "intent": "Send the invoice to Sam",
      "args": ["from": "alex@mail.example", "to": ["sam@example.com"], "subject": "Invoice 1042", "body": "Hi Sam, invoice 1042 is due on 12 December."],
      "review": ["write": true, "reason": "sends an email"],
      "labels": ["confidentiality": "private", "sources": [["name": "Gmail"], ["name": "Gmail"]]],
    ]
    if let outcome { payload["outcome"] = outcome }
    return ["id": id, "chatId": "c1", "created": created, "deadline": created + 600_000, "fingerprint": fingerprint, "revision": revision, "status": status, "payload": payload]
  }

  static func shell(id: String = "p2", status: String = "pending", granted: Bool = false, capabilityIds: [String] = [], offer: Bool = true, created: Double = 1_700_000_100_000) -> [String: Any] {
    var payload: [String: Any] = [
      "kind": "job", "jobId": "j1",
      "input": ["kind": "shell", "command": "curl -q https://api.example.com/rates/latest", "cwd": "~/code/invoices", "workerId": "w1"],
      "computer": ["id": "w1", "name": "Workbox"],
      "review": ["reason": "reads from the network", "flagged": []],
      "labels": ["confidentiality": "private", "sources": []],
    ]
    if offer {
      payload["capabilityOffer"] = ["sink": "net.read", "scope": ["hosts": ["api.example.com"], "methods": ["GET", "HEAD"]], "dataClass": "private", "expiries": ["30d", "90d", "none"]]
    }
    if granted {
      payload["granted"] = true
      payload["grantedExpiresAt"] = created + 30 * 86_400_000
      payload["capabilityIds"] = capabilityIds
    }
    return ["id": id, "chatId": "c1", "created": created, "deadline": created + 600_000, "fingerprint": "fp-\(id)", "revision": 1, "status": status, "payload": payload]
  }

  static func workspace(policy: [[String: Any]] = [], approvals: [[String: Any]] = [], owner: Bool = true, extra: [String: Any] = [:]) -> Data {
    var data: [String: Any] = ["policyCards": policy, "approvals": approvals, "workers": [["id": "w1", "name": "Workbox"]], "viewer": ["owner": owner]]
    data.merge(extra) { _, new in new }
    return try! JSONSerialization.data(withJSONObject: ["data": data, "meta": ["requestId": "r", "contractVersion": "1"]])
  }

  static func reply(policy: [[String: Any]] = [], approvals: [[String: Any]] = [], owner: Bool = true) -> ScriptedServer.Reply {
    .result(HTTPResult(status: 200, headers: [:], body: workspace(policy: policy, approvals: approvals, owner: owner)))
  }

  static func card(_ row: [String: Any], approvals: Bool = false) -> DecisionCard {
    let set = DecisionCardSet.decode(workspace(policy: approvals ? [] : [row], approvals: approvals ? [row] : []))!
    return set.cards[0]
  }

  static func decided(_ status: String) -> ScriptedServer.Reply {
    ScriptedServer.ok(#"{"id":"p1","chatId":"c1","requestKey":"k","fingerprint":"fp-1","revision":4,"payload":{"kind":"tool"},"status":"\#(status)","deadline":1,"created":1}"#)
  }
}
