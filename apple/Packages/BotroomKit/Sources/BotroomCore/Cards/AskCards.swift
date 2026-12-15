import Foundation

public struct QuestionAsk: Equatable, Sendable {
  public struct Question: Equatable, Sendable {
    public let text: String
    public let options: [String]
  }

  public static let answerLimit = 1000

  public let questions: [Question]
  public let step: Int
  public let answers: [String]
  public let delivery: String?

  public var current: Question? { questions.indices.contains(step) ? questions[step] : nil }
  public var savedAnswer: String { answers.indices.contains(step) ? answers[step] : "" }

  public static func limited(_ text: String, to limit: Int = answerLimit) -> String {
    guard text.utf16.count > limit else { return text }
    var kept = ""
    var length = 0
    for character in text {
      length += character.utf16.count
      guard length <= limit else { break }
      kept.append(character)
    }
    return kept
  }
}

public struct TimezoneAsk: Equatable, Sendable {
  public struct Reminder: Equatable, Sendable {
    public let prompt: String
    public let time: String
  }

  public let current: String?
  public let suggested: String?
  public let saved: String?
  public let reminder: Reminder?
  public let reminderRequested: Bool
  public let scheduled: Bool
  public let proposed: Bool

  public var initial: String {
    [suggested, current].compactMap { $0 }.first { TimeZone(identifier: $0) != nil } ?? ""
  }

  public var continuation: String {
    if reminderRequested { return "Saving also schedules the reminder you already asked for. No second approval is needed." }
    if reminder != nil { return "Saving prepares this reminder’s approval card here. It does not activate a reminder." }
    return "This changes no computer or account permissions."
  }

  public var effect: String {
    "Saving changes the workspace timezone for future daily requests. Existing schedules and approvals keep their reviewed timezone."
      + (current.map { " Currently \($0)." } ?? "")
  }
}

public enum SettingInputValue: Equatable, Sendable {
  case string(String)
  case bool(Bool)
  case number(Double)
  case strings([String])
  case null

  init?(_ raw: Any) {
    if raw is NSNull {
      self = .null
    } else if let number = raw as? NSNumber {
      if type(of: number) == type(of: NSNumber(value: true)) {
        self = .bool(number.boolValue)
      } else {
        self = .number(number.doubleValue)
      }
    } else if let string = raw as? String {
      self = .string(string)
    } else if let list = raw as? [Any] {
      let strings = list.compactMap { $0 as? String }
      guard strings.count == list.count else { return nil }
      self = .strings(strings)
    } else {
      return nil
    }
  }
}

public struct SettingChangeAsk: Equatable, Sendable {
  public let setting: String
  public let title: String
  public let reason: String
  public let input: [String: SettingInputValue]

  public init(setting: String, title: String, reason: String, input: [String: SettingInputValue]) {
    self.setting = setting
    self.title = title
    self.reason = reason
    self.input = input
  }

  public func string(_ key: String) -> String? {
    if case .string(let value) = input[key] { value } else { nil }
  }

  public func bool(_ key: String) -> Bool? {
    if case .bool(let value) = input[key] { value } else { nil }
  }

  public func number(_ key: String) -> Double? {
    if case .number(let value) = input[key] { value } else { nil }
  }

  public func strings(_ key: String) -> [String]? {
    if case .strings(let value) = input[key] { value } else { nil }
  }

  public var isOpenOnly: Bool { setting == "open_settings" }
  public var isAppleHealthEnable: Bool { setting == "apple_health" && bool("enabled") == true }

  public var homeSection: String? {
    switch setting {
    case "computer_access": "computers"
    case "auto_review", "revoke_rule": "safety"
    case "secret_bots", "remove_secret": "secrets"
    case "budget": "usage"
    case "household_sharing": "models"
    case "apple_health": "apple-health"
    case "open_settings": string("section")
    default: nil
    }
  }

  public var homeLabel: String? {
    switch setting {
    case "computer_access": "Open Computers"
    case "auto_review", "revoke_rule": "Open Safety"
    case "secret_bots", "remove_secret": "Open Secrets"
    case "budget": "Open Usage & limits"
    case "household_sharing": "Open Models"
    case "apple_health": "Open Apple Health"
    case "open_settings": string("actionLabel") ?? "Open Settings"
    default: nil
    }
  }

  public var warning: String? {
    switch setting {
    case "remove_secret": "This deletes the saved secret. You will need to add it again if a bot needs it."
    case "revoke_rule": "This removes the rule. Future requests will fall back to the default check."
    default: nil
    }
  }

  public var isSupported: Bool {
    switch setting {
    case "computer_access", "auto_review", "revoke_rule", "secret_bots", "remove_secret", "budget", "household_sharing", "apple_health":
      true
    case "open_settings":
      homeSection != nil
    default:
      false
    }
  }

  public var applyLabel: String {
    if isOpenOnly { return homeLabel ?? "Open Settings" }
    if setting == "apple_health" { return bool("enabled") == true ? "Connect Apple Health" : "Disconnect" }
    return "Apply"
  }

  public var busyLabel: String {
    if isOpenOnly { return "Opening…" }
    if isAppleHealthEnable { return "Connecting…" }
    return "Applying…"
  }
}

public struct ScheduleAsk: Equatable, Sendable {
  public let prompt: String
  public let spec: ScheduleSpec
  public let occurrences: [Date]
  public let saved: Date?
  public let delivery: String?

  public init(prompt: String, spec: ScheduleSpec, occurrences: [Date], saved: Date?, delivery: String? = nil) {
    self.prompt = prompt
    self.spec = spec
    self.occurrences = occurrences
    self.saved = saved
    self.delivery = delivery
  }

  public var callMe: Bool { delivery == "call" }
  public var hasPassed: Bool { !spec.isWatch && occurrences.isEmpty }

  public func timing(device: TimeZone = .current, locale: Locale = .current) -> String {
    let words = spec.words(device: device, locale: locale)
    if case .once = spec { return "\(words) (\(device.identifier))" }
    return words
  }

  public func nextRuns(device: TimeZone = .current, locale: Locale = .current) -> [String] {
    if case .interval(let minutes, nil) = spec, !hasPassed { return [1, 2, 3].map { "\($0 * minutes) minutes after approval" } }
    let zone = spec.timezone.flatMap(TimeZone.init(identifier:)) ?? device
    return occurrences.map { "\(ScheduleSpec.moment($0, zone: zone, locale: locale)) \(zone.secondsFromGMT(for: $0) == 0 ? "GMT" : zone.abbreviation(for: $0) ?? zone.identifier)" }
  }
}

public struct ScheduleChangeAsk: Equatable, Sendable {
  public enum Action: String, Sendable { case pause, resume, edit, delete }

  public struct State: Equatable, Sendable {
    public let prompt: String
    public let spec: ScheduleSpec
  }

  public struct Change: Equatable, Sendable, Identifiable {
    public let id: String
    public let action: Action
    public let before: State?
    public let after: State?
  }

  public let target: String
  public let targetBotId: String?
  public let note: String?
  public let canDecide: Bool
  public let changes: [Change]
  public let workspaceZone: String?

  public var count: String { changes.count == 1 ? "a schedule change" : "\(changes.count) schedule changes" }
}

extension ScheduleChangeAsk.Change {
  public var verb: String {
    switch action {
    case .pause: "Pause"
    case .resume: "Resume"
    case .edit: "Change"
    case .delete: "Delete"
    }
  }

  public var what: String { before?.prompt ?? "a schedule" }

  public func detail(workspaceZone: String?, device: TimeZone = .current, locale: Locale = .current) -> String {
    guard let before else { return "" }
    let was = before.spec.words(workspaceZone: workspaceZone, device: device, locale: locale)
    guard action == .edit, let after else { return was }
    let now = after.spec.words(workspaceZone: workspaceZone, device: device, locale: locale)
    let timing = was == now ? now : "\(was) → \(now)"
    return after.prompt == before.prompt ? timing : "\(timing) · new task: \(after.prompt)"
  }
}

public enum CardAnswer: Equatable, Sendable {
  case answer(String), back, cancelQuestion
  case timezone(String), cancelTimezone
  case applySettingChange, cancelSettingChange
  case schedule(Bool)
  case scheduleChange(Bool)
  case saveSkill(SkillChanges?), dismissSkill
  case keepRule(Bool)
  case policy(Bool)
  case grant(GrantChoice)
  case alwaysAllow
  case goAhead(GoalChoice?), dontGoAhead
  case narrow(workspace: String, folder: String)
  case saveSecret, useSecret, cancelSecret
  case setup(SetupStep)

  public enum Choice: Equatable, Sendable { case yes, no, back }

  public var choice: Choice {
    switch self {
    case .answer, .timezone, .applySettingChange, .schedule(true), .scheduleChange(true), .saveSkill, .keepRule(true), .policy(true), .grant, .alwaysAllow, .goAhead, .narrow, .saveSecret, .useSecret: .yes
    case .back: .back
    case .cancelQuestion, .cancelTimezone, .cancelSettingChange, .schedule(false), .scheduleChange(false), .dismissSkill, .keepRule(false), .policy(false), .dontGoAhead, .cancelSecret: .no
    case .setup(let step): step.choice
    }
  }
}

extension DecisionCard {
  public var draftKey: String? {
    switch content {
    case .question(let ask): "intent:\(rawId):\(ask.step)"
    case .timezone: "setting:\(rawId)"
    case .skill: "skill:\(rawId)"
    case .narrow: "narrow:\(rawId):\(fingerprint)"
    case .setup(let ask): "setup:\(rawId):\(ask.step)"
    default: nil
    }
  }

  public var viewKey: String { draftKey ?? (isTrust ? "\(id):\(fingerprint)" : id) }

  public var initialEntry: String {
    switch content {
    case .question(let ask): ask.savedAnswer
    case .timezone(let ask): ask.initial
    case .narrow(let ask): NarrowEntry(entry: "\(ask.workspaceId ?? ask.knownWorkspaces.first ?? "")\n\(ask.path)").entry
    case .setup(let ask): ask.savedAnswer
    default: ""
    }
  }
}
