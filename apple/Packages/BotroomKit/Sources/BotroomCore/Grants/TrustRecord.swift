import Foundation

extension DecisionCard {
  func trustRecord(zone: TimeZone, time: String?, locale: Locale = .current) -> CardRecordLine? {
    guard !isPending else { return nil }
    func line(_ text: String, _ symbol: CardRecordLine.Symbol, timed: Bool = true, undo: [String] = [], detail: String? = nil, goalActs: [GoalAct] = [], settings: String? = nil) -> CardRecordLine {
      CardRecordLine(text: [text, timed ? time : nil].compactMap { $0 }.joined(separator: " · "), symbol: symbol, undoCapabilityIds: undo, detail: detail, goalActs: goalActs, settings: settings)
    }
    switch content {
    case .plan(let plan):
      return planRecord(plan, zone: zone, locale: locale, line: { line($0, $1, timed: $2, undo: $3, goalActs: $4) })
    case .access where status == .approved:
      return line("You allowed: \(AccessAsk.title.dropLast().lowercased())", .granted)
    case .narrow where status == .approved:
      return line("You allowed: add this folder rule", .granted, settings: CardRecordLine.safety)
    case .narrow where status == .denied:
      return line("You denied: add this folder rule", .denied)
    case .credential(let ask):
      switch status {
      case .approved:
        let words = ask.oneTime
          ? "Sent once (not saved): \(ask.label)"
          : ask.kind == .grant ? "You let \(ask.bot.name) use \(ask.label)" : "Saved to your vault: \(ask.label)"
        return line(words, .granted, detail: ask.waiting ? "Waiting to continue the original task." : nil, settings: ask.oneTime ? nil : ask.home.section)
      case .cancelled: return line("You cancelled the request: \(ask.label)", .denied)
      default: return line("Request expired: \(ask.label)", .denied)
      }
    default: return nil
    }
  }

  private func planRecord(_ plan: PlanAsk, zone: TimeZone, locale: Locale, line: (String, CardRecordLine.Symbol, Bool, [String], [GoalAct]) -> CardRecordLine) -> CardRecordLine? {
    let bot = plan.bot.name
    switch status {
    case .denied:
      return line(plan.goal == nil ? "You declined the plan: \(plan.clause)" : "You declined the plan. \(bot) will only work on this while you’re here.", .denied, true, [], [])
    case .approved:
      guard let goal = plan.goal else {
        let ids = plan.granted?.capabilityIds ?? []
        if !plan.live, !plan.ended, !ids.isEmpty { return line("You took back what \(bot) could do for this task: \(plan.clause)", .denied, true, [], []) }
        return line("You let \(bot) \(plan.clause) for this task", .granted, false, plan.live ? ids : [], [])
      }
      guard goal.state == .ended else {
        let until = goal.endsAt ?? (created ?? .now).addingTimeInterval(Double(goal.choice.endsInDays) * 86_400)
        return line("You let \(bot) work on \(goal.named) until \(GoalPlan.day(until, zone: zone, locale: locale)), spending up to \(GoalPlan.dollars(goal.choice.spendLimitMicros, locale: locale))",
                    .granted, false, [], goal.state == .limit ? [.raise, .stop] : [.stop])
      }
      switch goal.endReason {
      case "stopped": return line("You stopped \(bot)’s work on \(goal.named). Nothing it was allowed for this goal still stands.", .denied, false, [], [])
      case "expired": return line("\(bot)’s time on \(goal.named) ran out. It carries on when you ask.", .denied, false, [], [])
      default: return line("\(bot) finished \(goal.named).", goal.endReason == "done" ? .granted : .denied, false, [], [])
      }
    default: return nil
    }
  }
}
