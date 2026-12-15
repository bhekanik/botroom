import Foundation

extension PreferenceAudit {
  public func words(_ row: PreferenceAuditRow, bot: String, zone: TimeZone, locale: Locale = .current) -> String {
    let change = changeWords(row, zone: zone, locale: locale)
    let said = change ?? "\(Self.settingName(row)) changed: \(readable(row.before)) → \(readable(row.after))"
    let asked = row.actor == "bot" && (change != nil || ["model", "chat_model", "schedule"].contains(row.key))
    let who = Self.actorWords(row.actor, bot: bot) + (asked ? " at your request" : "")
    return [said, row.created.map { DecisionCard.shortTime($0, zone: zone, locale: locale) }, who].compactMap { $0 }.joined(separator: " · ")
  }

  public func lastChangeWords(_ row: PreferenceAuditRow, zone: TimeZone, locale: Locale = .current) -> String {
    let undone = row.actor == "undo"
    let time = row.created.map { " · \(DecisionCard.shortTime($0, zone: zone, locale: locale))" } ?? ""
    return "\(undone ? "Changed back" : "Changed") from \(readable(row.before))\(time)\(undone ? "" : " \(Self.actorWords(row.actor, bot: nil))")"
  }

  static func actorWords(_ actor: String, bot: String?) -> String {
    switch actor {
    case "undo": "undone"
    case "bot": "by \(bot.flatMap { $0.isEmpty ? nil : $0 } ?? "the bot")"
    case "human": "by you"
    default: "by \(actor)"
    }
  }

  static func settingName(_ row: PreferenceAuditRow) -> String {
    switch row.key {
    case "responsibility": return "Instructions"
    case "model": return "Default model"
    case "chat_model": return "Chat model"
    case "face": return "Face"
    case "schedule_prompt", "schedule": return "Schedule"
    default:
      let name = row.key.isEmpty ? "preference" : row.key.replacingOccurrences(of: "_", with: " ")
      return name.prefix(1).uppercased() + name.dropFirst()
    }
  }

  func readable(_ value: String) -> String {
    guard let parsed = PreferenceAuditRow.parsed(value) else { return value.isEmpty ? "not set" : value }
    if parsed is NSNull { return "not set" }
    if let words = parsed as? String { return words.isEmpty ? "not set" : words }
    guard let object = parsed as? [String: Any] else { return value }
    guard let model = object["model"] as? String else { return "changed" }
    return name(of: model, provider: object["provider"] as? String)
  }

  private func name(of model: String, provider: String?) -> String {
    models.first { $0.id == model && $0.provider == provider }?.name ?? model
  }

  private func changeWords(_ row: PreferenceAuditRow, zone: TimeZone, locale: Locale) -> String? {
    switch row.key {
    case "name": nameWords(row)
    case "schedule": scheduleWords(row, zone: zone, locale: locale)
    case "face": Self.pair(row).map { $0.after == nil ? "Went back to the default face" : "Changed the face" }
    default: nil
    }
  }

  private typealias Pair = (before: [String: Any]?, after: [String: Any]?)

  private static func pair(_ row: PreferenceAuditRow) -> Pair? {
    func read(_ value: String) -> [String: Any]?? {
      guard let parsed = PreferenceAuditRow.parsed(value) else { return nil }
      if parsed is NSNull { return .some(nil) }
      return (parsed as? [String: Any]).map { .some($0) }
    }
    guard let before = read(row.before), let after = read(row.after) else { return nil }
    return (before, after)
  }

  private func nameWords(_ row: PreferenceAuditRow) -> String? {
    func read(_ object: [String: Any]?) -> (name: String, aliases: [String])? {
      guard let object, let name = object["name"] as? String else { return nil }
      return (name, JSON.objects(object["aliases"]).compactMap { $0["name"] as? String })
    }
    guard let pair = Self.pair(row), let before = read(pair.before), let after = read(pair.after) else { return nil }
    if before.name != after.name { return "Renamed \(before.name) → \(after.name)" }
    let released = before.aliases.filter { !after.aliases.contains($0) }
    if !released.isEmpty { return "Released old name \(released.joined(separator: ", "))" }
    let restored = after.aliases.filter { !before.aliases.contains($0) }
    return restored.isEmpty ? nil : "Restored old name \(restored.joined(separator: ", "))"
  }

  private func scheduleWords(_ row: PreferenceAuditRow, zone: TimeZone, locale: Locale) -> String? {
    struct Schedule { let prompt: String; let shape: String; let enabled: Bool
      var name: String { "“\(prompt.count > 60 ? "\(prompt.prefix(59))…" : prompt)”" }
    }
    func read(_ object: [String: Any]?) -> Schedule?? {
      guard let object else { return .some(nil) }
      guard let prompt = object["prompt"] as? String, let spec = ScheduleSpec(object["spec"]) else { return nil }
      return Schedule(prompt: prompt, shape: spec.words(workspaceZone: timezone, device: zone, locale: locale), enabled: object["enabled"] as? Bool == true)
    }
    guard let pair = Self.pair(row), let before = read(pair.before), let after = read(pair.after) else { return nil }
    switch (before, after) {
    case (nil, nil): return nil
    case (let before?, nil): return "Deleted \(before.name)"
    case (nil, let after?): return "Restored \(after.name)"
    case (let before?, let after?):
      if before.shape != after.shape { return "Changed \(after.name): \(before.shape) → \(after.shape)" }
      if before.prompt != after.prompt { return "Reworded \(before.name) → \(after.name)" }
      return before.enabled == after.enabled ? nil : "\(after.enabled ? "Resumed" : "Paused") \(after.name)"
    }
  }
}
