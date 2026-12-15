import Foundation

public struct OpenRouterSettings: Equatable, Sendable, Decodable {
  public struct Model: Equatable, Identifiable, Sendable, Decodable {
    struct Price: Equatable, Sendable, Decodable { let input: Double?; let output: Double? }
    public let id: String
    public let name: String
    public let lab: String?
    public let enabled: Bool
    let hidden: Bool
    let tier: String?
    let intelligence: Double?
    let tokensPerSecond: Double?
    let price: Price?

    func help(group: String?) -> String {
      [group, lab, ModelMeasure.evidence(intelligence: intelligence, speed: tokensPerSecond), priceWords].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var priceWords: String? {
      guard let input = price?.input, let output = price?.output else { return nil }
      return "\(Self.money(input)) in · \(Self.money(output)) out per 1M tokens"
    }

    private static func money(_ value: Double) -> String {
      "$" + value.formatted(.number.precision(.fractionLength(2...3)).rounded(rule: .toNearestOrAwayFromZero).locale(Locale(identifier: "en_US")))
    }
  }
  struct Models: Equatable, Sendable, Decodable { let curated: [Model]; let others: [Model]; let ranking: String }
  public struct RankingKey: Equatable, Sendable, Decodable {
    public let connected: Bool
    public let storage: Bool
    let readable: Bool?
    let last4: String?

    var saved: SavedKey { SavedKey(connected: connected, readable: readable ?? false, last4: last4) }
  }
  public struct Rankings: Equatable, Sendable, Decodable {
    public let mode: String
    public let error: String?
    public let key: RankingKey?
    let fetched: Double?
    let models: Double?
    let revision: Int?

    public var measured: Bool { mode == "measured" }
  }

  public let connected: Bool
  public let usingHouseholdKey: Bool
  public let storage: Bool
  public let modelsError: String?
  public let rankings: Rankings?
  let readable: Bool?
  let last4: String?
  let updated: Double?
  let fetched: Double?
  let models: Models?
  var householdCanUse: Bool? = nil

  var saved: SavedKey { SavedKey(connected: connected, readable: readable ?? false, last4: last4, updated: updated) }
}

extension OpenRouterSettings {
  public var canRefresh: Bool { connected && readable == true }
  public var offersModels: Bool { connected || usingHouseholdKey }
  public var loadsModels: Bool { models == nil }
  public var usesMeasuredData: Bool { models?.ranking == "measured" }

  public var tone: ServiceTone {
    if usingHouseholdKey && !connected { return .online }
    if !connected { return .off }
    return readable == true ? .online : .attention
  }

  public var status: String {
    if !connected { return "Pay per use for Claude, Gemini, Grok and more, from your own OpenRouter key. Only your requests use it." }
    if readable != true { return "Your saved key can’t be read. Remove it and add it again." }
    return "Key ending \(last4 ?? "····"). Only your requests use it."
  }

  public var shownRows: [PickerRow] {
    func rows(_ tier: String, _ group: String) -> [PickerRow] {
      (models?.curated ?? []).filter { $0.tier == tier }.map { PickerRow(id: $0.id, label: $0.name, help: $0.help(group: group), on: $0.enabled) }
    }
    return rows("fast", "Fast") + rows("strongest", "Strongest")
  }

  public func moreRows(includeHidden: Bool) -> [PickerRow] {
    (models?.others ?? []).filter { includeHidden || !$0.hidden || $0.enabled }.map { PickerRow(id: $0.id, label: $0.name, help: $0.help(group: nil), on: $0.enabled) }
  }

  func isOn(_ id: String) -> Bool? { ((models?.curated ?? []) + (models?.others ?? [])).first { $0.id == id }?.enabled }

  public var rankingHelp: String {
    if usesMeasuredData {
      let day = Self.day(rankings?.fetched).map { " Updated \($0)." } ?? ""
      return "Strongest: the five highest Intelligence Index scores. Fast: the quickest measured models scoring at least the median.\(day)"
    }
    return rankings?.mode == "curated" ? "The newest of each curated family: Claude, Gemini, GPT and Grok."
      : "The newest of each curated family until measured data is available."
  }

  public var rankingKeyStatus: String {
    guard let key = rankings?.key else { return "" }
    if !key.connected { return "Free key. Botroom reads the model list about once a day." }
    if key.readable != true { return "The saved key can’t be read. Remove it and add it again." }
    let day = Self.day(rankings?.fetched).map { " · updated \($0)" } ?? ""
    return "Key ending \(key.last4 ?? "····") · \(Int(rankings?.models ?? 0)) models\(day)"
  }

  public var rankingKeyTone: ServiceTone {
    guard let key = rankings?.key, key.connected else { return .off }
    return key.readable == true && rankings?.error == nil ? .online : .attention
  }

  private static func day(_ milliseconds: Double?) -> String? {
    guard let milliseconds, milliseconds > 0 else { return nil }
    return Date(timeIntervalSince1970: milliseconds / 1000).formatted(.dateTime.day().month(.abbreviated))
  }
}

public enum ServiceTone: Equatable, Sendable { case online, off, attention }

public struct PickerRow: Equatable, Identifiable, Sendable {
  public let id: String
  public let label: String
  public var help: String?
  public let on: Bool

  public init(id: String, label: String, help: String? = nil, on: Bool) {
    self.id = id
    self.label = label
    self.help = help
    self.on = on
  }

  public static func found(_ rows: [PickerRow], search: String) -> [PickerRow] {
    let words = search.lowercased().split(whereSeparator: \.isWhitespace)
    return rows.filter { row in words.allSatisfy { "\(row.label) \(row.help ?? "")".lowercased().contains($0) } }
  }
}
