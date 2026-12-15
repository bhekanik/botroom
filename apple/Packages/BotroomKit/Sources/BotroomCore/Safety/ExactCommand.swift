import Foundation

public struct ExactCommand: Equatable, Sendable {
  public let command: String
  public let bot: TrustBot

  public static let limit = 500
  public static let computers = "Every computer with Full access"
  public static let lasts = "Until you remove it in Settings → Safety"

  public func label(_ botName: String) -> String { "Always allow this exact command for \(botName)" }

  public var rows: [TrustRow] {
    [TrustRow(name: "Bot", words: bot.name), TrustRow(name: "Where", words: Self.computers), TrustRow(name: "Expires", words: Self.lasts)]
  }

  init?(_ value: Any?, command: String, bot: TrustBot?) {
    guard let rule = value as? [String: Any], let bot, TrustShape.only(rule, ["scope", "botId", "action", "decision", "command", "exact"]),
          JSON.string(rule["scope"]) == "bot", JSON.string(rule["botId"]) == bot.id, JSON.string(rule["action"]) == "computer_run", JSON.string(rule["decision"]) == "allow",
          rule["exact"] as? Bool == true, let exact = JSON.string(rule["command"]), exact == RuleWire.spaced(command),
          command.utf16.count <= Self.limit, TrustShape.isShown(exact), !command.contains(where: \.isNewline) else { return nil }
    self.command = exact
    self.bot = bot
  }
}

public struct BotSafety: Equatable, Sendable {
  public let rules: Int
  public let secrets: [String]

  public var permissions: String { rules == 1 ? "1 rule for this bot" : "\(rules) rules for this bot" }
  public var secretsLine: String { secrets.isEmpty ? "None. It asks in the chat when it needs one." : secrets.joined(separator: ", ") }

  static func decode(_ body: Data, botId: String) -> BotSafety? {
    guard let workspace = SafetyWorkspace.decode(body) else { return nil }
    return BotSafety(rules: workspace.policy?.rules.filter { $0.botId == botId }.count ?? 0,
                     secrets: workspace.secretLabels(forBot: botId, mine: workspace.bot(botId)?.mine == true))
  }
}
