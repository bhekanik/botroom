import Foundation

public struct FollowedWork: Equatable, Sendable {
  public let botId: String
  public let botName: String
  public let chatId: String
  public let startedAt: Date

  public init(botId: String, botName: String, chatId: String, startedAt: Date) {
    self.botId = botId
    self.botName = botName
    self.chatId = chatId
    self.startedAt = startedAt
  }
}

public struct BotWorkPlan: Equatable, Sendable {
  public enum Ending: Equatable, Sendable {
    case needsYou(String)
    case done
    case failed
  }

  public var ending: Ending?
  public var following: FollowedWork?
  public var statusText: String?

  private static let starts: Set<String> = ["thinking", "working", "writing"]
  private static let continues = starts.union(["waiting"])

  public static func next(following: FollowedWork?, bots: [RosterBot], chatIds: [String: String], now: Date = Date()) -> BotWorkPlan {
    guard !bots.isEmpty else { return BotWorkPlan(following: following) }
    if let following, let bot = bots.first(where: { $0.id == following.botId }), let state = bot.activity?.state,
       continues.contains(state), chat(of: bot, chatIds) == following.chatId {
      return BotWorkPlan(following: following, statusText: status(of: bot))
    }
    var plan = BotWorkPlan()
    if let following { plan.ending = ending(of: bots.first { $0.id == following.botId }) }
    for bot in bots {
      guard let state = bot.activity?.state, starts.contains(state), let chatId = chat(of: bot, chatIds) else { continue }
      plan.following = FollowedWork(botId: bot.id, botName: bot.name, chatId: chatId, startedAt: bot.activity?.since ?? now)
      plan.statusText = status(of: bot)
      break
    }
    return plan
  }

  private static func chat(of bot: RosterBot, _ chatIds: [String: String]) -> String? {
    let chatId = bot.activity?.chatId ?? chatIds[bot.id]
    return chatId?.isEmpty == false ? chatId : nil
  }

  private static func status(of bot: RosterBot) -> String {
    let label = bot.activity?.label?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return label.isEmpty ? "Working on your request" : label
  }

  private static func ending(of bot: RosterBot?) -> Ending {
    if bot?.needsYou == true { return .needsYou(bot?.activity?.label ?? "Needs your input") }
    return bot?.activity?.state == "failed" ? .failed : .done
  }
}
