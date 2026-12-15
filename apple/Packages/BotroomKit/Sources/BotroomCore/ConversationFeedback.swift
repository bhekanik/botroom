public struct ConversationFeedback: Sendable {
  public struct Change: Equatable, Sendable {
    public let announceState: String?
    public let done: Bool
    public let decision: Bool
  }

  private var botId: String?
  private var previous: BotActivity?

  public init() {}

  public mutating func reset(bot: RosterBot) {
    botId = bot.id
    previous = bot.activity
  }

  public mutating func update(bot: RosterBot, live: Bool, active: Bool) -> Change {
    let before = previous
    let sameBot = botId == bot.id
    reset(bot: bot)
    guard live, active, sameBot, let before, let activity = bot.activity else {
      return Change(announceState: nil, done: false, decision: false)
    }
    let changed = activity.state != before.state
    let decision = (activity.needsYouCount ?? (bot.needsYou ? 1 : 0)) >
      (before.needsYouCount ?? (before.needsYou == true || before.state == "needs-you" ? 1 : 0))
    return Change(announceState: changed ? activity.state : nil,
                  done: changed && activity.state == "done", decision: decision)
  }
}
