import Foundation

public struct RunStopRetry: Decodable, Equatable, Sendable {
  public let runId: String
  public let operationId: String
  public let expectedRevision: Int?
}

public struct RunAcknowledgement: Decodable, Equatable, Sendable {
  public let runId: String
  public let text: String?
  public let plan: String?

  public var displayText: String? {
    if let plan, !plan.isEmpty { return "Plan: \(plan)" }
    if let text, !text.isEmpty { return text }
    return nil
  }
}

public struct BotComputerStatus: Decodable, Equatable, Sendable {
  public let state: String
  public let host: String?
  public let controlledBy: String?
  public let inUse: Bool?
  public let needsYou: Bool?
  public let needsReason: String?

  public var isWorking: Bool { state == "starting" || (inUse ?? (state == "running")) }

  public var needsPerson: Bool { needsYou == true || controlledBy == "you" }

  public var isActive: Bool { isWorking || needsPerson }

  public static func showsBarAgain(from old: BotComputerStatus?, to now: BotComputerStatus?) -> Bool {
    guard let now, now.isActive else { return true }
    guard now.needsPerson else { return false }
    return old?.needsYou != now.needsYou || old?.controlledBy != now.controlledBy || old?.needsReason != now.needsReason
  }
}

public struct RunRetry: Decodable, Equatable, Sendable {
  public let runId: String
  public let canRetry: Bool
  public let startedWork: Bool?

  public init(runId: String, canRetry: Bool, startedWork: Bool? = nil) {
    self.runId = runId
    self.canRetry = canRetry
    self.startedWork = startedWork
  }
}

public struct RunChat: Decodable, Equatable, Sendable {
  public let id: String
  public let botId: String
  public var archived: Bool? = nil
  public var busy: Bool? = nil
  public var lastRunStatus: String? = nil
  public var lastRunId: String? = nil
  public var runStarted: Double? = nil
  public var runDeadline: Double? = nil
  public var acknowledgement: RunAcknowledgement? = nil
  public var stopRetry: RunStopRetry? = nil
  public var preview: String? = nil
  public var title: String? = nil
  public var kind: String? = nil
  public var groupId: String? = nil
  public var canSend: Bool? = nil
}

struct ActivityTransitions {
  static let busy: Set<String> = ["thinking", "writing", "working"]
  private var previous: [String: BotActivity] = [:]
  private var awaiting: [String: (chatId: String?, until: Date)] = [:]
  private(set) var doneUntil: [String: Date] = [:]

  mutating func update(_ bots: [RosterBot], chats: [RunChat], now: Date) {
    let ids = Set(bots.map(\.id))
    previous = previous.filter { ids.contains($0.key) }
    awaiting = awaiting.filter { ids.contains($0.key) }
    doneUntil = doneUntil.filter { ids.contains($0.key) && $0.value > now }
    for bot in bots {
      guard let activity = bot.activity else { continue }
      let before = previous.updateValue(activity, forKey: bot.id)
      if let before, Self.busy.contains(before.state), activity.state == "idle" {
        awaiting[bot.id] = (before.chatId, now.addingTimeInterval(5))
      } else if activity.state != "idle" {
        awaiting[bot.id] = nil
        doneUntil[bot.id] = nil
      }
      guard let wait = awaiting[bot.id] else { continue }
      guard now <= wait.until else { awaiting[bot.id] = nil; continue }
      let runs = chats.filter { $0.botId == bot.id && (wait.chatId == nil || $0.id == wait.chatId) }
      if runs.contains(where: { $0.busy == true }) { continue }
      if runs.contains(where: { $0.lastRunStatus == "completed" }) {
        doneUntil[bot.id] = now.addingTimeInterval(1.8)
        awaiting[bot.id] = nil
      } else if runs.contains(where: { $0.lastRunStatus != nil && $0.lastRunStatus != "running" }) {
        awaiting[bot.id] = nil
      }
    }
  }

  func shown(_ bot: RosterBot) -> RosterBot {
    guard let activity = bot.activity, activity.state == "idle", doneUntil[bot.id] != nil else { return bot }
    var result = bot
    result.activity = BotActivity(state: "done", since: activity.since,
                                  needsYou: activity.needsYou, needsYouCount: activity.needsYouCount, chatId: activity.chatId)
    return result
  }

  var nextExpiry: Date? { doneUntil.values.min() }
}
