import Foundation

public struct UsageReport: Decodable, Equatable, Sendable {
  public struct Totals: Decodable, Equatable, Sendable {
    public let moneyMicros: Double
    public let tokens: Double
    public let computerSeconds: Double
    public let events: Double
  }
  public enum LimitState: Decodable, Equatable, Sendable {
    case ok, warning, reached
    public init(from decoder: Decoder) throws {
      switch try decoder.singleValueContainer().decode(String.self) {
      case "warning": self = .warning
      case "reached": self = .reached
      default: self = .ok
      }
    }
  }
  public struct Overall: Decodable, Equatable, Sendable {
    public let capMicros: Double?
    public let spentMicros: Double
    public let state: LimitState
  }
  public struct Budget: Decodable, Equatable, Identifiable, Sendable {
    public let source: String
    public let capMicros: Double?
    public let spentMicros: Double
    public let state: LimitState
    public var id: String { source }
  }
  public struct FixedCost: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let monthlyMicros: Double
  }
  public struct Plan: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let label: String
    public let tokens: Double
    public let previousTokens: Double
    public let unreported: Double
  }
  public struct Day: Decodable, Equatable, Identifiable, Sendable {
    public let day: String
    public let money: [String: Double]
    public let tokens: [String: Double]
    public let seconds: [String: Double]
    public var id: String { day }
  }
  public struct Bot: Decodable, Equatable, Sendable {
    public let botId: String
    public let amountMicros: Double
    public let tokens: Double
    public let seconds: Double
    public let model: String?
  }
  public struct Job: Decodable, Equatable, Identifiable, Sendable {
    public let job: String
    public let amountMicros: Double
    public let tokens: Double
    public let seconds: Double
    public let routes: [String]?
    public var id: String { job }
  }
  public struct Run: Decodable, Equatable, Sendable {
    public let runId: String?
    public let at: Double
    public let botId: String?
    public let chatId: String
    public let kind: String?
    public let model: String?
    public let amountMicros: Double
    public let tokens: Double
  }

  public let month: String
  public let currentMonth: String
  public let timezone: String
  public let today: String?
  public let previousMonth: String
  public let comparedTo: String
  public let owner: Bool
  public let totals: Totals
  public let previous: Totals
  public let workspace: Totals?
  public let budgets: [Budget]
  public let overall: Overall
  public let fixed: [FixedCost]
  public let plans: [Plan]
  public let daily: [Day]
  public let bots: [Bot]
  public let jobs: [Job]
  public let topRuns: [Run]

  public var isCurrent: Bool { month == currentMonth }
  public var isEmpty: Bool { totals.events == 0 && totals.moneyMicros == 0 }
  public var overallBudget: Budget {
    Budget(source: UsageLimit.overall, capMicros: overall.capMicros, spentMicros: overall.spentMicros, state: overall.state)
  }

  public func budget(_ source: String) -> Budget? {
    source == UsageLimit.overall ? overallBudget : budgets.first { $0.source == source }
  }

  static func decode(_ body: Data) -> UsageReport? {
    struct Envelope: Decodable { let data: UsageReport }
    return (try? JSONDecoder().decode(Envelope.self, from: body))?.data
  }
}

public struct UsageBook: Equatable, Sendable {
  public let report: UsageReport
  public let names: WorkspaceNames
}

public enum UsageView: String, CaseIterable, Identifiable, Sendable {
  case money, tokens, time
  public var id: String { rawValue }
  public var title: String {
    switch self {
    case .money: "Money"
    case .tokens: "Tokens"
    case .time: "Computer time"
    }
  }
  public var sources: [UsageSource] {
    switch self {
    case .money: [.openrouter, .speech, .webSearch, .cloudComputer, .manual]
    case .tokens: [.subscriptionModel, .openrouter, .nativeAgent, .localModel, .customModel]
    case .time: [.cloudComputer, .workerComputer]
    }
  }
}

public enum UsageSource: String, CaseIterable, Identifiable, Sendable {
  case subscriptionModel = "subscription_model", openrouter, localModel = "local_model", customModel = "custom_model"
  case nativeAgent = "native_agent", cloudComputer = "cloud_computer", workerComputer = "worker_computer", manual, speech
  case webSearch = "web_search"
  public var id: String { rawValue }
  public var label: String {
    switch self {
    case .subscriptionModel: "Subscription"
    case .openrouter: "OpenRouter"
    case .localModel: "Local models"
    case .customModel: "Other providers"
    case .nativeAgent: "Coding agents"
    case .cloudComputer: "Cloud computers"
    case .workerComputer: "Your computers"
    case .manual: "Fixed costs"
    case .speech: "Voice"
    case .webSearch: "Web search"
    }
  }
}

extension UsageReport.Day {
  public func values(_ view: UsageView) -> [(source: UsageSource, value: Double)] {
    let numbers = switch view {
    case .money: money
    case .tokens: tokens
    case .time: seconds
    }
    return view.sources.map { ($0, max(0, numbers[$0.rawValue] ?? 0)) }
  }

  public func parts(_ view: UsageView) -> [(source: UsageSource, value: Double)] { values(view).filter { $0.value > 0 } }

  public func total(_ view: UsageView) -> Double { values(view).reduce(0) { $0 + $1.value } }
}

extension UsageReport {
  public func totals(_ view: UsageView) -> [(source: UsageSource, total: Double)] {
    view.sources.map { source in
      (source, daily.reduce(0) { sum, day in sum + (day.values(view).first { $0.source == source }?.value ?? 0) })
    }.filter { $0.total > 0 }
  }
}
