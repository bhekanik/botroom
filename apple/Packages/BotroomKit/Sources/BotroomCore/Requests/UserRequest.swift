import Foundation

public struct UserRequest: Equatable, Identifiable, Sendable {
  public enum Symbol: Equatable, Sendable { case secure, permission, question }

  public let id: String
  public let title: String
  public let kind: String
  public let status: String
  public let answerable: Bool
  public let unneeded: Bool?
  let created: Date?
  let sourceEntryId: String?

  public var symbol: Symbol {
    switch kind {
    case "credential": .secure
    case "policy", "approval": .permission
    default: .question
    }
  }

  public var line: String { "\(Self.kinds[kind] ?? "Request") · \(Self.statuses[status] ?? status)" }
  public var offersFeedback: Bool { ["conversation", "intent"].contains(kind) && unneeded != nil }

  public var card: String? { kind == "conversation" ? sourceEntryId.map { "message-\($0)" } : id }

  private static let statuses = [
    "pending": "Waiting for you", "answered": "Answered", "saved": "Provided", "approved": "Approved", "allowed": "Allowed", "denied": "Declined",
    "cancelled": "Cancelled", "expired": "Expired", "withdrawn": "Withdrawn", "superseded": "Replaced",
  ]
  private static let kinds = [
    "conversation": "Question in conversation", "intent": "Question", "credential": "Secure input", "policy": "Permission", "approval": "Computer approval",
    "setting": "Setting", "skill": "Skill", "schedule": "Schedule", "schedule-change": "Schedule change", "reconnect": "App sign-in",
  ]

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), let kind = JSON.string(row["kind"]), let title = row["title"] as? String, let status = row["status"] as? String,
          let answerable = row["answerable"] as? Bool else { return nil }
    self.id = id; self.kind = kind; self.title = title; self.status = status; self.answerable = answerable
    unneeded = row["unneeded"] as? Bool
    created = JSON.date(row["created"])
    sourceEntryId = JSON.string(row["sourceEntryId"])
  }
}

public struct RequestList: Equatable, Sendable {
  public let chatId: String?
  public let available: Bool
  public let requests: [UserRequest]
  public let next: Int?

  static let none = RequestList(chatId: nil, available: false, requests: [], next: nil)

  public var past: [UserRequest] { requests.filter { !$0.answerable } }

  static func decode(_ body: Data, chatId: String) -> RequestList? {
    guard let data = PanelAccess.data(body), let available = data["available"] as? Bool, data["requests"] is [Any] else { return nil }
    return RequestList(chatId: chatId, available: available, requests: available ? JSON.objects(data["requests"]).compactMap(UserRequest.init) : [],
                       next: available ? JSON.count(data["nextOffset"]) : nil)
  }

  func adding(_ page: RequestList) -> RequestList {
    var seen: [String: Int] = [:]
    var rows: [UserRequest] = []
    for row in requests + page.requests {
      if let index = seen[row.id] { rows[index] = row } else { seen[row.id] = rows.count; rows.append(row) }
    }
    return RequestList(chatId: chatId, available: page.available, requests: rows, next: page.next)
  }
}

public struct RequestSections: Equatable, Sendable {
  public let rows: [WaitingItem]

  public var sections: [(section: WaitingItem.Section, rows: [WaitingItem])] {
    WaitingItem.Section.allCases.map { section in (section, rows.filter { $0.section == section }) }.filter { !$0.1.isEmpty }
  }

  public static func count(_ section: WaitingItem.Section, _ rows: [WaitingItem]) -> Int {
    section == .results ? rows.count : rows.reduce(0) { $0 + max(1, $1.asks) }
  }

  public init(_ attention: AttentionSnapshot?, botId: String, botName: String, list: RequestList?) {
    var rows = (attention?.items ?? []).filter { $0.botId == botId && $0.section != .results }
    if let list, list.available, let chat = list.chatId {
      for request in list.requests where request.kind == "conversation" && request.answerable {
        guard let card = request.card, !rows.contains(where: { $0.chatId == chat && ($0.id == "\(chat):\(request.id)" || $0.anchor == card) }) else { continue }
        rows.append(WaitingItem(id: "\(chat):\(request.id)", section: .waiting, botId: botId, chatId: chat, title: botName, detail: "Needs your answer · \(request.title)",
                                 at: request.created.map { $0.timeIntervalSince1970 * 1000 }, anchor: card, asks: 1))
      }
    }
    self.rows = rows
  }

  public static func request(for row: WaitingItem, in list: RequestList?) -> UserRequest? {
    guard let list, list.available, let chat = list.chatId, row.chatId == chat else { return nil }
    return list.requests.first { "\(chat):\($0.id)" == row.id || ($0.kind == "conversation" && $0.card == row.anchor) }
  }
}
