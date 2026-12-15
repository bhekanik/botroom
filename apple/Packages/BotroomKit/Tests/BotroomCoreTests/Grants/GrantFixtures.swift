import Foundation
@testable import BotroomCore

enum GrantFixtures {
  static let day: Double = 86_400_000
  static var now: Double { (Date.now.timeIntervalSince1970 * 1000).rounded() }
  static var bots: [[String: Any]] { [["id": "pa", "name": "PA", "access": ["mine": true]], ["id": "dev", "name": "DevBot", "access": ["mine": false]]] }
  static var chats: [[String: Any]] { [["id": "c1", "botId": "pa"]] }
  static var jobs: [[String: Any]] { [["id": "j1", "botId": "pa"]] }

  static func offer(_ changes: [String: Any?] = [:], scope: [String: Any] = ["hosts": ["api.example.com"], "methods": ["GET", "HEAD"]]) -> [String: Any] {
    var offer: [String: Any?] = ["sink": "net.read", "scope": scope, "dataClass": "private", "expiry": "90d", "expiries": ["30d", "90d"]]
    offer.merge(changes) { _, new in new }
    return offer.compactMapValues { $0 }
  }

  static var sendScope: [String: Any] { ["recipients": ["sam@example.com"]] }

  static func shell(offer: [String: Any]? = GrantFixtures.offer(), status: String = "pending", fingerprint: String = "fg", revision: Int = 7, deadline: Double? = nil,
                    granted: [String: Any] = [:], changes: [String: Any?] = [:]) -> [String: Any] {
    var payload: [String: Any?] = ["kind": "job", "jobId": "j1", "input": ["kind": "shell", "command": "curl https://api.example.com/rates", "workerId": "w1"],
                                   "computer": ["id": "w1", "name": "Workbox"], "review": ["reason": "reads", "flagged": [String]()], "capabilityOffer": offer]
    payload.merge(granted) { _, new in new }
    payload.merge(changes) { _, new in new }
    return card(payload.compactMapValues { $0 }, status: status, fingerprint: fingerprint, revision: revision, deadline: deadline)
  }

  static func reach(offer: [String: Any]? = GrantFixtures.offer(), status: String = "pending", granted: [String: Any] = [:], grantOnly: Bool = true, bot: String? = "pa", grant: String? = nil) -> [String: Any] {
    var review: [String: Any] = ["reason": "not listed", "destination": "api.example.com", "words": "reach api.example.com", "title": "Reach api.example.com"]
    if let grant { review["grant"] = grant }
    var payload: [String: Any?] = ["kind": "tool", "tool": "cloud_action", "args": [String: Any](), "review": review, "capabilityOffer": offer, "botId": bot, "account": "owner",
                                   "grantOnly": grantOnly ? true : nil]
    payload.merge(granted) { _, new in new }
    return card(payload.compactMapValues { $0 }, status: status, fingerprint: "fg", revision: 7)
  }

  static func grantMade(_ expiry: Double?) -> [String: Any] { ["granted": true, "grantedExpiresAt": expiry ?? NSNull(), "capabilityIds": ["cap-1"]] }

  static var line: [String: Any] { ["sink": "net.send", "recipients": ["sam@example.com"], "origin": "named"] }

  static func task(lines: [[String: Any]] = [line], status: String = "pending", changes: [String: Any] = [:]) -> [String: Any] {
    var payload: [String: Any] = ["kind": "task", "rootRunId": "run", "account": "owner", "botId": "pa", "principals": ["pa"], "intent": "Book the trip", "marked": false, "lines": lines]
    payload.merge(changes) { _, new in new }
    return card(payload, status: status, fingerprint: "fp", revision: 2)
  }

  static func goal(days: Int = 7, spend: Int = 5_000_000, status: String = "pending", live: [String: Any] = [:], changes: [String: Any] = [:]) -> [String: Any] {
    var terms: [String: Any] = ["workItemId": "w-1", "title": "Flat search", "doneWhen": "Three flats are listed", "endsInDays": days, "spendLimitMicros": spend]
    terms.merge(live) { _, new in new }
    return task(lines: [], status: status, changes: changes.merging(["goal": terms]) { _, new in new })
  }

  static func access(_ changes: [String: Any?] = [:], status: String = "pending") -> [String: Any] {
    var payload: [String: Any?] = ["kind": "access", "access": ["kind": "worker_file", "workerId": "w1", "workspaceId": "household", "action": "write", "botId": "pa"], "chatId": "c1",
                                   "preview": "Grant only typed write in configured workspace household on Workbox to this bot."]
    payload.merge(changes) { _, new in new }
    return card(payload.compactMapValues { $0 }, status: status, fingerprint: "fa", revision: 3)
  }

  static func fill(_ changes: [String: Any?] = [:], status: String = "pending") -> [String: Any] {
    var payload: [String: Any?] = ["kind": "secret_fill", "cloudJobId": "cj", "botId": "pa", "account": "owner", "credential": "council_login", "host": "council.example.org", "target": "Password",
                                   "label": "Council login", "review": ["reason": "x"]]
    payload.merge(changes) { _, new in new }
    return card(payload.compactMapValues { $0 }, status: status, fingerprint: "fs", revision: 3)
  }

  static func narrowing(_ changes: [String: Any?] = [:], status: String = "pending", fingerprint: String = "fn") -> [String: Any] {
    var payload: [String: Any?] = ["kind": "narrowing", "action": "write", "path": "council-tax", "question": "Which workspace and folder should this bot stop accessing?"]
    payload.merge(changes) { _, new in new }
    return card(payload.compactMapValues { $0 }, status: status, fingerprint: fingerprint, revision: 3)
  }

  static func credential(kind: String = "new", status: String = "pending", fingerprint: String = "fc", changes: [String: Any?] = [:]) -> [String: Any] {
    var row: [String: Any?] = ["id": "k1", "chatId": "c1", "botId": "pa", "kind": kind, "status": status, "name": "council_login", "label": "Council login", "purpose": "Sign in to read the bill.",
                               "fields": [["name": "username", "label": "User name", "secret": false], ["name": "password", "label": "Password", "secret": true, "hint": "8 characters or more"]],
                               "use": ["hosts": ["council.example.org"], "commands": ["mxr"]], "howTo": ["url": "https://council.example.org/help", "steps": ["Open your profile", "Copy the code"]],
                               "retention": "until_removed", "fingerprint": fingerprint, "created": 1_700_000_000_000.0, "deadline": NSNull(), "delivery": NSNull()]
    row.merge(changes) { _, new in new }
    return row.compactMapValues { $0 }
  }

  static func card(_ payload: [String: Any], status: String, fingerprint: String, revision: Int, deadline: Double? = nil) -> [String: Any] {
    ["id": "g1", "chatId": "c1", "created": 1_700_000_000_000.0, "deadline": deadline ?? now + 600_000, "fingerprint": fingerprint, "revision": revision, "status": status, "payload": payload]
  }

  static func data(_ rows: [[String: Any]], bots: [[String: Any]] = bots, chats: [[String: Any]] = chats, jobs: [[String: Any]] = jobs) -> Data {
    CardFixtures.workspace(policy: rows.filter { $0["payload"] != nil }, extra: ["credentialRequests": rows.filter { $0["payload"] == nil }, "bots": bots, "chats": chats, "jobs": jobs])
  }

  static func reply(_ rows: [[String: Any]]) -> ScriptedServer.Reply { .result(HTTPResult(status: 200, headers: [:], body: data(rows))) }
  static func parsed(_ row: [String: Any]) -> DecisionCard { DecisionCardSet.decode(data([row]))!.cards[0] }

  static func answerer(_ server: ScriptedServer) -> ApprovalAnswerer {
    ApprovalAnswerer(client: NotificationsClient(http: server), ledger: AnswerLedger(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
  }

  static func send(_ server: ScriptedServer, _ row: [String: Any], _ answer: CardAnswer, secret: SecretValues? = nil) async -> AskResult {
    await answerer(server).answer(ask: parsed(row), answer, secret: secret, chatId: "c1", profile: CardFixtures.profile, cookie: "tok")
  }

  @MainActor static func store(_ server: ScriptedServer, current: @escaping @MainActor () -> Bool = { true }, held: @escaping @MainActor () -> Bool = { false },
                               signedOut: @escaping @MainActor () -> Void = {}) -> DecisionCardStore {
    let notifications = NotificationsClient(http: server)
    return DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: notifications, answerer: answerer(server),
                             commands: CommandClient(http: server), isCurrent: current, isHeld: held, onSignedOut: signedOut)
  }
}

enum TrustKind: String, CaseIterable, Sendable {
  case grant, task, goal, access, fill, narrow, credential, vault

  static let month = GrantFixtures.day * 30

  func row(_ status: String = "pending", fingerprint: String? = nil) -> [String: Any] {
    var row: [String: Any] = switch self {
    case .grant: GrantFixtures.shell(status: status, granted: status == "approved" ? GrantFixtures.grantMade(GrantFixtures.now + Self.month) : [:])
    case .task: GrantFixtures.task(status: status, changes: status == "applied" ? ["granted": true, "capabilityIds": ["cap-1"], "grantedExpiresAt": GrantFixtures.now + Self.month, "live": true] : [:])
    case .goal: GrantFixtures.goal(days: status == "applied" ? 14 : 7, spend: status == "applied" ? 2_000_000 : 5_000_000, status: status,
                                   changes: status == "applied" ? ["granted": true, "capabilityIds": [String]()] : [:])
    case .access: GrantFixtures.access(status: status)
    case .fill: GrantFixtures.fill(status: status)
    case .narrow: GrantFixtures.narrowing(status: status)
    case .credential: GrantFixtures.credential(status: status)
    case .vault: GrantFixtures.credential(kind: "grant", status: status)
    }
    if let fingerprint { row["fingerprint"] = fingerprint }
    return row
  }

  var card: DecisionCard { GrantFixtures.parsed(row()) }
  var yes: CardAnswer {
    switch self {
    case .grant: .grant(GrantChoice(expiry: .days30, scope: .bot))
    case .task: .goAhead(nil)
    case .goal: .goAhead(GoalChoice(endsInDays: 14, spendLimitMicros: 2_000_000))
    case .access, .fill: .policy(true)
    case .narrow: .narrow(workspace: "household", folder: "council-tax")
    case .credential: .saveSecret
    case .vault: .useSecret
    }
  }
  var no: CardAnswer? {
    switch self {
    case .grant, .narrow: nil
    case .task, .goal: .dontGoAhead
    case .access, .fill: .policy(false)
    case .credential, .vault: .cancelSecret
    }
  }
  @MainActor var secret: SecretValues? { self == .credential ? SecretFixtures.filled(card) : nil }
  var path: String {
    switch self {
    case .narrow: "POST /api/v1/policy-cards/g1/narrow"
    case .credential, .vault: "POST /api/v1/credential-requests/k1/answer"
    default: "POST /api/v1/policy-cards/g1/decision"
    }
  }
  var accepted: String {
    switch self {
    case .grant, .fill: "approved"
    case .credential, .vault: "saved"
    default: "applied"
    }
  }
  var refused: String { self == .credential || self == .vault ? "cancelled" : "denied" }
  var stale: String {
    switch self {
    case .narrow: "Narrowing question is stale, changed or cancelled."
    case .credential, .vault: "This credential request is stale, expired, stopped or already answered."
    default: "Review is stale, settled, expired or cancelled."
    }
  }
}

enum SecretFixtures {
  static let user = "fixture-user"
  static let password = "FIXTURE-not-a-real-secret-71"

  @MainActor static func entry() -> SecretEntry {
    let entry = SecretEntry()
    _ = entry.open()
    entry["username"] = user
    entry["password"] = password
    return entry
  }

  @MainActor static func filled(_ card: DecisionCard) -> SecretValues? {
    guard case .credential(let ask) = card.content else { return nil }
    return entry().take(for: ask)
  }
}
