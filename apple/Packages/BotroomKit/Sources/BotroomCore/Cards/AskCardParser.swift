import Foundation

struct AskCardContext {
  let bots: [String: String]
  let schedules: [[String: Any]]
  let workspaceZone: String?

  init(_ data: [String: Any]) {
    bots = Dictionary(JSON.objects(data["bots"]).compactMap { row in JSON.string(row["id"]).flatMap { id in JSON.string(row["name"]).map { (id, $0) } } },
                      uniquingKeysWith: { first, _ in first })
    schedules = JSON.objects(data["schedules"])
    workspaceZone = JSON.string((data["settings"] as? [String: Any])?["timezone"])
  }
}

enum AskCardParser {
  static func cards(_ data: [String: Any]) -> [DecisionCard] {
    let context = AskCardContext(data)
    var cards: [DecisionCard] = []
    cards += JSON.objects(data["intentQuestions"]).compactMap(question)
    cards += JSON.objects(data["settingCards"]).compactMap(setting)
    cards += JSON.objects(data["scheduleProposals"]).compactMap { schedule($0, context) }
    cards += JSON.objects(data["scheduleChanges"]).compactMap { scheduleChange($0, context) }
    return cards
  }

  static func question(_ row: [String: Any]) -> DecisionCard? {
    make(row, source: .question, prefix: "intent", need: "Needs your answer") {
      let listed = JSON.objects(row["questions"])
      let questions = listed.compactMap { item in
        JSON.string(item["question"]).map { QuestionAsk.Question(text: $0, options: JSON.strings(item["options"])) }
      }
      guard JSON.string(row["fingerprint"]) != nil, JSON.count(row["revision"]) != nil, let step = JSON.count(row["step"]),
            !questions.isEmpty, questions.count == listed.count else { return nil }
      let ask = QuestionAsk(questions: questions, step: step, answers: JSON.strings(row["answers"]), delivery: JSON.string(row["delivery"]))
      return JSON.string(row["status"]) == "pending" && ask.current == nil ? nil : .question(ask)
    }
  }

  static func setting(_ row: [String: Any]) -> DecisionCard? {
    make(row, source: .setting, prefix: "setting", need: "Needs a setting from you") {
      guard JSON.string(row["chatId"]) != nil else { return nil }
      if JSON.string(row["setting"]) == "change" {
        guard let change = row["change"] as? [String: Any],
              let setting = JSON.string(change["setting"]),
              let title = JSON.string(change["title"]),
              let reason = JSON.string(change["reason"]),
              let rawInput = change["input"] as? [String: Any] else { return nil }
        var input: [String: SettingInputValue] = [:]
        for (key, value) in rawInput {
          guard let parsed = SettingInputValue(value) else { return nil }
          input[key] = parsed
        }
        return .settingChange(SettingChangeAsk(setting: setting, title: title, reason: reason, input: input))
      }
      guard JSON.string(row["setting"]) == "timezone" else { return nil }
      var reminder: TimezoneAsk.Reminder?
      if let schedule = row["schedule"] as? [String: Any] {
        guard let prompt = JSON.string(schedule["prompt"]), let time = JSON.string(schedule["time"]) else { return nil }
        reminder = TimezoneAsk.Reminder(prompt: prompt, time: time)
      }
      return .timezone(TimezoneAsk(
        current: JSON.string(row["currentTimezone"]), suggested: JSON.string(row["suggestedTimezone"]), saved: JSON.string(row["timezone"]),
        reminder: reminder, reminderRequested: JSON.string(row["reminderRequestId"]) != nil, scheduled: JSON.string(row["scheduleId"]) != nil,
        proposed: JSON.string(row["proposalId"]) != nil))
    }
  }

  static func schedule(_ row: [String: Any], _ context: AskCardContext) -> DecisionCard? {
    make(row, source: .schedule, prefix: "schedule", need: "Needs you to confirm a schedule") {
      guard let prompt = JSON.string(row["prompt"]), let spec = ScheduleSpec(row["spec"]) else { return nil }
      let chat = JSON.string(row["chatId"])
      let saved = context.schedules.first { JSON.string($0["chatId"]) == chat && JSON.string($0["prompt"]) == prompt }
      let delivery = (row["spec"] as? [String: Any]).flatMap { JSON.string($0["delivery"]) }
      return .schedule(ScheduleAsk(prompt: prompt, spec: spec, occurrences: (row["occurrences"] as? [Any] ?? []).compactMap(JSON.date),
                                   saved: JSON.date(saved?["nextDue"]), delivery: delivery))
    }
  }

  static func scheduleChange(_ row: [String: Any], _ context: AskCardContext) -> DecisionCard? {
    make(row, source: .scheduleChange, prefix: "schedule-change", need: "Needs you to confirm a schedule") {
      let listed = JSON.objects(row["changes"])
      let changes = listed.compactMap(change)
      guard !changes.isEmpty, changes.count == listed.count else { return nil }
      let botId = JSON.string(row["botId"])
      return .scheduleChange(ScheduleChangeAsk(
        target: botId.flatMap { context.bots[$0] } ?? "another bot", targetBotId: botId, note: JSON.string(row["note"]),
        canDecide: row["canDecide"] as? Bool ?? false, changes: changes, workspaceZone: context.workspaceZone))
    }
  }

  private static func change(_ row: [String: Any]) -> ScheduleChangeAsk.Change? {
    guard let id = JSON.string(row["scheduleId"]), let action = JSON.string(row["action"]).flatMap(ScheduleChangeAsk.Action.init(rawValue:)),
          let before = state(row["before"]) else { return nil }
    let after = state(row["after"])
    if action == .edit, after == nil { return nil }
    return ScheduleChangeAsk.Change(id: id, action: action, before: before, after: after)
  }

  private static func state(_ value: Any?) -> ScheduleChangeAsk.State? {
    guard let row = value as? [String: Any], let prompt = JSON.string(row["prompt"]), let spec = ScheduleSpec(row["spec"]) else { return nil }
    return ScheduleChangeAsk.State(prompt: prompt, spec: spec)
  }

  private static func make(_ row: [String: Any], source: DecisionCard.Source, prefix: String, need: String,
                           content: () -> DecisionCard.Content?) -> DecisionCard? {
    guard let id = JSON.string(row["id"]), let status = JSON.string(row["status"]) else { return nil }
    guard let content = content() else { return DecisionCardParser.handOff(row, prefix: prefix, need: need) }
    return DecisionCard(id: "\(prefix)-\(id)", source: source, rawId: id, chatId: JSON.string(row["chatId"]), created: JSON.date(row["created"]),
                        deadline: nil, fingerprint: JSON.string(row["fingerprint"]) ?? "", revision: JSON.count(row["revision"]) ?? 0,
                        status: DecisionCard.Status(status), intent: nil, content: content)
  }
}
