import Foundation

public enum SearchKindFilter: String, CaseIterable, Identifiable, Sendable {
  case message, decision, result, work, artifact, memory, constraint

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .message: "Messages"
    case .decision: "Decisions"
    case .result: "Results"
    case .work: "Work"
    case .artifact: "Artifacts"
    case .memory: "Memory"
    case .constraint: "Constraints"
    }
  }

  public var kinds: [SearchKind] {
    switch self {
    case .message: [.message]
    case .decision: [.decision]
    case .result: [.result]
    case .work: [.work]
    case .artifact: [.artifact]
    case .memory: [.memory, .memoryChange]
    case .constraint: [.constraint]
    }
  }
}

public enum SearchWhen: Int, CaseIterable, Identifiable, Sendable {
  case week = 7, month = 30, year = 365

  public var id: Int { rawValue }

  public var label: String {
    switch self {
    case .week: "Past week"
    case .month: "Past month"
    case .year: "Past year"
    }
  }
}

public struct SearchFilters: Equatable, Sendable {
  public var kinds: Set<SearchKindFilter> = []
  public var bot: String? { didSet { if bot != oldValue { artifact = nil } } }
  public var person: String?
  public var artifact: String?
  public var when: SearchWhen?

  public init(bot: String? = nil) { self.bot = bot }

  public var isEmpty: Bool { self == SearchFilters() }

  func queryItems(now: Date) -> [URLQueryItem] {
    var items: [URLQueryItem] = []
    let chosen = SearchKindFilter.allCases.filter(kinds.contains).flatMap(\.kinds)
    if !chosen.isEmpty { items.append(URLQueryItem(name: "kinds", value: chosen.map(\.rawValue).joined(separator: ","))) }
    for (name, value) in [("bot", bot), ("person", person), ("artifact", artifact)] {
      if let value { items.append(URLQueryItem(name: name, value: value)) }
    }
    if let when {
      let from = now.addingTimeInterval(-Double(when.rawValue) * 86_400)
      items.append(URLQueryItem(name: "from", value: BotActivity.formatISODate(from)))
    }
    return items
  }
}

public enum SearchGrouping: String, CaseIterable, Identifiable, Sendable {
  case best, bot, kind, date

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .best: "Best match"
    case .bot: "Bot"
    case .kind: "Kind"
    case .date: "Date"
    }
  }
}

public struct SearchGroup: Identifiable, Equatable, Sendable {
  public let id: String
  public let label: String?
  public let botId: String?
  public var results: [SearchResult]

  public static func arrange(_ results: [SearchResult], by grouping: SearchGrouping, zone: TimeZone, locale: Locale = .current) -> [SearchGroup] {
    guard !results.isEmpty else { return [] }
    if grouping == .best { return [SearchGroup(id: "best", label: nil, botId: nil, results: results)] }
    var groups: [SearchGroup] = []
    let ordered = grouping == .date
      ? results.enumerated().sorted { a, b in
          let left = a.element.date ?? .distantPast, right = b.element.date ?? .distantPast
          return left == right ? a.offset < b.offset : left > right
        }.map(\.element)
      : results
    for result in ordered {
      let key: (id: String, label: String, botId: String?)
      switch grouping {
      case .bot: key = (result.botId ?? "", result.botName ?? "No bot", result.botId)
      case .kind:
        let filter = SearchKindFilter.allCases.first { $0.kinds.contains(result.kind) }
        key = (filter?.id ?? result.kind.rawValue, filter?.label ?? result.kind.label, nil)
      case .date, .best:
        var style = Date.FormatStyle(locale: locale, timeZone: zone)
        style = style.month(.wide).year()
        let month = result.date?.formatted(style) ?? "No date"
        key = (month, month, nil)
      }
      if let index = groups.firstIndex(where: { $0.id == key.id }) {
        groups[index].results.append(result)
      } else {
        groups.append(SearchGroup(id: key.id, label: key.label, botId: key.botId, results: [result]))
      }
    }
    return groups
  }
}
