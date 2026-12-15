import Foundation

extension DecisionCard {
  func askRecord(botId: String? = nil, zone: TimeZone, time: String?, locale: Locale) -> CardRecordLine? {
    guard !isPending else { return nil }
    func line(_ verb: String, _ what: String? = nil, _ symbol: CardRecordLine.Symbol, _ detail: String? = nil, next: String? = nil, sheet: URL? = nil,
              settings: String? = nil, settingsLabel: String? = nil, panel: CardRecordLine.PanelLink? = nil) -> CardRecordLine {
      let words = what.map { "\(verb): \($0)" } ?? verb
      return CardRecordLine(text: [words, time].compactMap { $0 }.joined(separator: " · "), symbol: symbol, undoCapabilityIds: [],
                            detail: detail, next: next, sheet: sheet, settings: settings, settingsLabel: settingsLabel, panel: panel)
    }
    switch content {
    case .question(let ask):
      switch status {
      case .answered:
        let waiting = ["pending", "submitting"].contains(ask.delivery ?? "")
        return line("You answered", ask.answers.joined(separator: " · "), .granted, waiting ? "Waiting to continue the original task." : nil)
      case .cancelled: return line("You cancelled the question", nil, .denied)
      case .invalidated: return line("Question no longer applies", nil, .timedOut)
      default: return line("Question expired", nil, .timedOut)
      }
    case .timezone(let ask):
      guard status == .answered else { return line("Setting change cancelled", nil, .denied, "No setting changed and no reminder was prepared.") }
      let detail = ask.scheduled ? "Your requested reminder is scheduled." : ask.proposed ? "The reminder is still awaiting approval." : nil
      return line("Timezone saved", ask.saved, .granted, detail)
    case .settingChange(let ask):
      guard status == .answered else { return line("Setting change cancelled", ask.title, .denied, "Nothing changed.") }
      return line("Setting changed", ask.title, .granted, nil, settings: ask.homeSection, settingsLabel: ask.homeLabel)
    case .schedule(let ask):
      let approved = status == .approved
      if case .watch(let watch) = ask.spec {
        let what = watch.arrival.prefix(1).uppercased() + watch.arrival.dropFirst() + " · " + watch.rhythm
        return line(approved ? "You approved a watch" : "You denied a watch", what, approved ? .granted : .denied,
                    approved ? "I’ll watch for it. You can pause or remove it in Work." : "No watch was started.",
                    panel: approved ? CardRecordLine.PanelLink(botId: botId, tab: "work", label: "Open Work") : nil)
      }
      return line(approved ? "You approved a schedule" : "You denied a schedule", "\(ask.prompt) · \(ask.timing(locale: locale))",
                  approved ? .granted : .denied, approved ? ask.savedLine(zone: zone, locale: locale) : "No schedule was created.",
                  panel: approved ? CardRecordLine.PanelLink(botId: botId, tab: "details", label: "Manage schedules") : nil)
    case .scheduleChange(let ask):
      let what = "\(ask.target)’s schedules"
      switch status {
      case .approved:
        let link = CardRecordLine.PanelLink(botId: ask.targetBotId, tab: "details",
                                            label: ask.targetBotId != nil ? "Open \(ask.target)" : "Manage schedules")
        return line("You approved \(ask.count)", what, .granted, "Applied. Change them again in that bot’s Details.", panel: link)
      case .other("stale"):
        return line("\(ask.count.prefix(1).uppercased())\(ask.count.dropFirst()) couldn’t apply", what, .denied,
                    "A schedule changed after this was proposed, so nothing was changed.")
      default: return line("You declined \(ask.count)", what, .denied, "Nothing was changed.")
      }
    case .rule(let ask):
      let kept = status == .approved
      let when = (ask.decided ?? created).map { Self.shortTime($0, zone: zone, locale: locale) }
      let words = "\(kept ? "You kept a rule" : "You dropped a rule"): \(ask.text)"
      return CardRecordLine(text: [words, when].compactMap { $0 }.joined(separator: " · "), symbol: kept ? .granted : .denied, undoCapabilityIds: [],
                            detail: kept ? "It applies from now on. Ask the bot to forget it to stop." : "Nothing was saved.")
    case .skill(let ask):
      switch status {
      case .approved:
        return line(ask.updates ? "Skill updated" : "Skill saved", ask.draft.name, .granted,
                    "It is yours, and it’s in Settings → Tools → Skills.",
                    settings: "skills", settingsLabel: "Open Skills")
      case .expired: return line("Skill draft lapsed", ask.draft.name, .denied, "Nothing was saved. Ask the bot to draft it again.")
      default: return line("Skill draft dismissed", ask.draft.name, .denied, "Nothing was saved.")
      }
    case .sheet(let ask):
      switch status {
      case .denied: return line("You denied", ask.summary, .denied, "Nothing was written.")
      case .expired: return line("Timed out, not written", ask.summary, .denied)
      case .cancelled, .invalidated: return line("Not written", ask.summary, .denied, "The request ended before it ran.")
      default: break
      }
      switch ask.run {
      case .fine: return nil
      case .uncertain:
        return line("Check the sheet", ask.summary, .denied, "Botroom sent the change but didn’t hear how it ended, so it may or may not have been made.",
                    next: "Open the sheet and check these cells. If they aren’t right, ask your bot to make the change again.", sheet: ask.link)
      case .failed(let reason):
        return line("Not changed", ask.summary, .denied, reason, next: "Ask your bot to make the change again. It will ask you to approve it first.")
      }
    default:
      return nil
    }
  }
}

extension ScheduleAsk {
  func savedLine(zone: TimeZone, locale: Locale) -> String {
    guard let next = saved ?? occurrences.first else { return "Saved. The result posts in this conversation." }
    let shown = spec.timezone.flatMap(TimeZone.init(identifier:)) ?? zone
    let when = next.formatted(Date.FormatStyle(locale: locale, timeZone: shown).weekday(.abbreviated).day().month(.abbreviated).hour().minute())
    return "Saved. Next run \(when). The result posts in this conversation."
  }
}
