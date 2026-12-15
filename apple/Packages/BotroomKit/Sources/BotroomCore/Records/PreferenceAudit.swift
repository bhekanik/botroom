import Foundation

public struct PreferenceAuditRow: Equatable, Identifiable, Sendable {
  public let id: Int
  public let actor: String
  public let setting: String
  public let before: String
  public let after: String
  public let created: Date?

  var key: String { setting.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? "" }
  var subject: String {
    let parts = setting.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
    return parts.count > 1 ? String(parts[1]) : ""
  }

  static func decode(_ value: Any?) -> [PreferenceAuditRow] {
    JSON.objects(value).compactMap { row in
      guard let id = JSON.count(row["id"]), let actor = row["actor"] as? String, let setting = row["setting"] as? String,
            let before = row["beforeValue"] as? String, let after = row["afterValue"] as? String else { return nil }
      return PreferenceAuditRow(id: id, actor: actor, setting: setting, before: before, after: after, created: JSON.date(row["created"]))
    }
  }
}

public struct PreferenceAudit: Equatable, Sendable {
  public struct Model: Equatable, Sendable {
    let provider: String
    let id: String
    let name: String
  }

  public let rows: [PreferenceAuditRow]
  let models: [Model]
  let timezone: String?

  static let shownLimit = 8

  init(rows: [PreferenceAuditRow], models: [Model] = [], timezone: String? = nil) {
    self.rows = rows
    self.models = models
    self.timezone = timezone
  }

  init(_ workspace: [String: Any]) {
    rows = PreferenceAuditRow.decode(workspace["preferenceAudit"])
    models = JSON.objects(workspace["models"]).compactMap { row in
      guard let provider = row["provider"] as? String, let id = row["id"] as? String, let name = row["name"] as? String else { return nil }
      return Model(provider: provider, id: id, name: name)
    }
    timezone = JSON.string((workspace["settings"] as? [String: Any])?["timezone"])
  }

  public func isSuperseded(_ row: PreferenceAuditRow) -> Bool { rows.contains { $0.setting == row.setting && $0.id > row.id } }

  public func lastChange(of setting: String) -> PreferenceAuditRow? {
    changes.filter { $0.setting == setting }.max { $0.id < $1.id }
  }

  func wasUndone(_ row: PreferenceAuditRow) -> Bool {
    rows.contains { $0.setting == row.setting && $0.id > row.id && $0.actor == "undo" }
  }

  func shown(chatId: String, calls: [PreferenceCall]) -> [PreferenceAuditRow] {
    let spans = calls.compactMap(\.span)
    func here(_ row: PreferenceAuditRow) -> Bool {
      switch row.scope {
      case .workspace: return false
      case .chat(let id): return id == chatId
      case .bot: break
      }
      if row.actor == "undo" {
        return rows.filter { $0.setting == row.setting && $0.id < row.id }.max { $0.id < $1.id }.map(here) ?? false
      }
      guard row.actor == "bot", let at = row.created else { return false }
      return spans.contains { $0.contains(at) }
    }
    return Array(changes.filter(here).prefix(Self.shownLimit))
  }

  private var changes: [PreferenceAuditRow] { rows.filter { !$0.isNoOp } }
}

extension PreferenceAuditRow {
  enum Scope { case workspace, chat(String), bot(String) }

  var scope: Scope {
    guard !subject.isEmpty else { return .workspace }
    if key == "chat_model" { return .chat(subject) }
    if ["name", "model", "responsibility", "face", "schedule_prompt", "schedule"].contains(key) { return .bot(subject) }
    return .workspace
  }

  var isNoOp: Bool {
    if before == after { return true }
    guard let first = Self.parsed(before), let second = Self.parsed(after) else { return false }
    return (first as AnyObject).isEqual(second)
  }

  static func parsed(_ value: String) -> Any? {
    try? JSONSerialization.jsonObject(with: Data(value.utf8), options: .fragmentsAllowed)
  }
}
