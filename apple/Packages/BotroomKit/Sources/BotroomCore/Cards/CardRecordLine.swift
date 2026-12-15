import Foundation

public struct CardRecordLine: Equatable, Sendable {
  public enum Symbol: Equatable, Sendable { case granted, denied, timedOut }

  public struct PanelLink: Equatable, Sendable {
    public let botId: String?
    public let tab: String
    public let label: String

    public init(botId: String? = nil, tab: String, label: String) {
      self.botId = botId
      self.tab = tab
      self.label = label
    }

    public func url(at address: BotroomAddress, fallbackBotId: String? = nil) -> URL? {
      guard let target = botId ?? fallbackBotId else { return nil }
      return address.url("/b/\(NotificationsClient.segment(target))?panel=\(NotificationsClient.segment(tab))")
    }
  }

  public let text: String
  public let symbol: Symbol
  public let undoCapabilityIds: [String]
  public let detail: String?
  public let next: String?
  public let sheet: URL?
  public let goalActs: [GoalAct]
  public let settings: String?
  public let settingsLabel: String?
  public let panel: PanelLink?
  public var hasUndo: Bool { !undoCapabilityIds.isEmpty }

  public init(text: String, symbol: Symbol, undoCapabilityIds: [String], detail: String? = nil, next: String? = nil, sheet: URL? = nil,
              goalActs: [GoalAct] = [], settings: String? = nil, settingsLabel: String? = nil, panel: PanelLink? = nil) {
    self.text = text
    self.symbol = symbol
    self.undoCapabilityIds = undoCapabilityIds
    self.detail = detail
    self.next = next
    self.sheet = sheet
    self.goalActs = goalActs
    self.settings = settings
    self.settingsLabel = settingsLabel
    self.panel = panel
  }

  public static let safety = "safety"
  public var manage: String { settingsLabel ?? (settings == Self.safety ? "Manage in Settings → Safety" : "Manage") }

  static let ran = ["running": "running", "completed": "finished", "failed": "failed", "needs_review": "outcome unknown", "cancelled": "stopped"]
  static let writeOutcome = [
    "failed": "Not made: the app refused it, or it stopped before it was sent.",
    "needs_review": "Botroom sent this but didn’t hear back, so it may or may not have happened. Check the app before asking again.",
  ]
}

extension DecisionCard {
  public func record(bot: String, botId: String? = nil, zone: TimeZone, locale: Locale = .current) -> CardRecordLine? {
    let time = created.map { Self.shortTime($0, zone: zone, locale: locale) }
    func line(_ verb: String, _ what: String?) -> String {
      [what.map { "\(verb): \($0)" } ?? verb, time].compactMap { $0 }.joined(separator: " · ")
    }
    if let record = trustRecord(zone: zone, time: time, locale: locale) { return record }
    if let record = askRecord(botId: botId, zone: zone, time: time, locale: locale) { return record }
    if case .blocked(let crossing) = content {
      return CardRecordLine(text: "Blocked by your rule: \(crossing)", symbol: .denied, undoCapabilityIds: [], settings: CardRecordLine.safety)
    }
    switch status {
    case .pending, .answered, .other: return nil
    case .denied:
      if case .send(let send) = content {
        return CardRecordLine(text: line("Not sent", send.subject.isEmpty ? nil : send.subject), symbol: .denied, undoCapabilityIds: [])
      }
      return CardRecordLine(text: line("You denied", crossingWords), symbol: .denied, undoCapabilityIds: [])
    case .expired: return CardRecordLine(text: line("Timed out, not run", nil), symbol: .timedOut, undoCapabilityIds: [])
    case .invalidated: return CardRecordLine(text: line("No longer applies", nil), symbol: .timedOut, undoCapabilityIds: [])
    case .cancelled: return CardRecordLine(text: line("Cancelled", nil), symbol: .timedOut, undoCapabilityIds: [])
    case .approved:
      if let granted = grantedAccess, let crossing = grantCrossing {
        if granted.revoked { return CardRecordLine(text: undoneWords(bot), symbol: .denied, undoCapabilityIds: []) }
        let text = "You gave \(bot) access to \(crossing) \(Self.lasts(granted.expiresAt, since: created ?? .now, locale: locale))"
        return CardRecordLine(text: text, symbol: .granted, undoCapabilityIds: granted.live ? granted.capabilityIds : [], settings: CardRecordLine.safety)
      }
      if case .command(let ask) = content, ask.remembered {
        let ran = ask.ran.flatMap { CardRecordLine.ran[$0] }.map { " · \($0)" } ?? ""
        return CardRecordLine(text: line("You always allowed", ask.short + ran), symbol: .granted, undoCapabilityIds: [], settings: CardRecordLine.safety)
      }
      if case .review(let review) = content, review.kind == .rule {
        return CardRecordLine(text: line("You allowed", review.settled), symbol: .granted, undoCapabilityIds: [], settings: CardRecordLine.safety)
      }
      if case .send(let send) = content {
        let verb = send.outcome == "done" ? "Sent" : "Approved to send"
        let detail = send.outcome.flatMap { CardRecordLine.writeOutcome[$0] }
        return CardRecordLine(text: line(verb, send.subject.isEmpty ? nil : send.subject), symbol: detail != nil ? .timedOut : .granted,
                              undoCapabilityIds: [], detail: detail)
      }
      if let outcome = writeOutcomeKey, let text = CardRecordLine.writeOutcome[outcome] {
        return CardRecordLine(text: text, symbol: .timedOut, undoCapabilityIds: [])
      }
      return nil
    }
  }

  public func undoneWords(_ bot: String) -> String {
    if case .plan(let plan) = content { return "You took back what \(plan.bot.name) could do for this task: \(plan.clause)" }
    return "\(bot) can no longer \(recordCrossing). You undid it."
  }

  private var recordCrossing: String {
    switch content {
    case .command(let command): command.offer?.crossing ?? command.crossing
    case .tool(let tool): tool.grantCrossing
    case .send(let send): send.offer?.crossing ?? send.crossing
    default: "do that"
    }
  }

  private var crossingWords: String? {
    switch content {
    case .send(let send): send.crossing
    case .command(let command): command.crossing
    case .tool(let tool): tool.crossing
    case .review(let review): review.settled
    case .access: AccessAsk.title.dropLast().lowercased()
    case .secretFill(let fill): fill.title.dropLast().lowercased()
    case .narrow: "add this folder rule"
    default: nil
    }
  }

  private var grantedAccess: Granted? {
    switch content {
    case .command(let command): command.granted
    case .tool(let tool): tool.granted
    case .send(let send): send.granted
    default: nil
    }
  }

  private var grantCrossing: String? {
    switch content {
    case .command(let command): command.offer?.crossing
    case .tool(let tool): tool.grantCrossing
    case .send(let send): send.offer?.crossing ?? send.crossing
    default: nil
    }
  }

  private var writeOutcomeKey: String? {
    switch content {
    case .send(let send): send.outcome
    case .tool(let tool): tool.outcome
    default: nil
    }
  }

  public static func time(_ date: Date, zone: TimeZone, locale: Locale = .current) -> String { shortTime(date, zone: zone, locale: locale) }

  static func shortTime(_ date: Date, zone: TimeZone, locale: Locale) -> String {
    date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, timeZone: zone))
  }

  static func lasts(_ expiresAt: Date?, since: Date, locale: Locale) -> String {
    guard let expiresAt else { return "until you revoke it" }
    let day: TimeInterval = 86_400
    let span = expiresAt.timeIntervalSince(since)
    let days = (span / day).rounded()
    if days >= 1, days <= 400, abs(span - days * day) < day { return days == 1 ? "for 1 day" : "for \(Int(days)) days" }
    return "until \(expiresAt.formatted(Date.FormatStyle(locale: locale).day().month(.abbreviated)))"
  }
}
