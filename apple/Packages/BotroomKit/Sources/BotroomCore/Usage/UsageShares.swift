import Foundation

public struct UsageBotLine: Equatable, Identifiable, Sendable {
  public let botId: String?
  public let removed: Int
  public let model: String?
  public let amountMicros: Double
  public let tokens: Double
  public let seconds: Double
  public let share: Double
  public var id: String { botId ?? "removed" }
}

extension UsageBook {
  public var botLines: [UsageBotLine] {
    let known = report.bots.filter { names.bots[$0.botId] != nil }
    let gone = report.bots.filter { names.bots[$0.botId] == nil }
    var rows = known.map { (botId: Optional($0.botId), removed: 0, model: $0.model, amount: $0.amountMicros, tokens: $0.tokens, seconds: $0.seconds) }
    if !gone.isEmpty {
      rows.append((nil, gone.count, nil, gone.reduce(0) { $0 + $1.amountMicros }, gone.reduce(0) { $0 + $1.tokens }, gone.reduce(0) { $0 + $1.seconds }))
    }
    rows.sort { ($0.amount, $0.tokens, $0.seconds) > ($1.amount, $1.tokens, $1.seconds) }
    let shares = UsageShares.of(rows.map { ($0.amount, $0.tokens, $0.seconds) })
    return zip(rows, shares).map { row, share in
      UsageBotLine(botId: row.botId, removed: row.removed, model: row.model, amountMicros: row.amount, tokens: row.tokens, seconds: row.seconds, share: share)
    }
  }

  public var jobLines: [(job: UsageReport.Job, share: Double)] {
    Array(zip(report.jobs, UsageShares.of(report.jobs.map { ($0.amountMicros, $0.tokens, $0.seconds) })))
  }

  public func modelName(_ model: String?) -> String? { model.map { names.models[$0] ?? $0 } }

  public func botName(_ run: UsageReport.Run) -> String? { run.botId.flatMap { names.bots[$0] } }

  public func chat(_ run: UsageReport.Run) -> (botId: String, chatId: String)? {
    guard let botId = run.botId, names.bots[botId] != nil, names.chats[run.chatId] != nil else { return nil }
    return (botId, run.chatId)
  }
}

enum UsageShares {
  static func of(_ rows: [(amount: Double, tokens: Double, seconds: Double)]) -> [Double] {
    let values = rows.contains { $0.amount > 0 } ? rows.map(\.amount) : rows.contains { $0.tokens > 0 } ? rows.map(\.tokens) : rows.map(\.seconds)
    let total = values.reduce(0, +)
    return values.map { total > 0 ? $0 / total : 0 }
  }
}
