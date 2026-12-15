import Foundation

public struct ModelEntry: Equatable, Identifiable, Sendable {
  public enum Group: String, CaseIterable, Sendable {
    case listed, included, paid, custom, older, unavailable

    public var title: String {
      switch self {
      case .listed: "If a model fails"
      case .included: "Included in your plan"
      case .paid: "Pay per use · OpenRouter"
      case .custom: "Other providers"
      case .older: "Older models"
      case .unavailable: "No longer offered"
      }
    }
  }

  public let id: ModelRef
  public let label: String
  public private(set) var group: Group
  public private(set) var groupTitle: String
  public let tier: String?
  public let lab: String?
  public let providerName: String
  public let detail: String
  public let price: ModelPrice
  public let disabled: String?
  let inUse: Bool
  let rank: Rank

  struct Rank: Equatable, Sendable {
    var price = Double.infinity
    var context = -1.0
    var intelligence: Double?
    var speed: Double?
  }

  public static let signInReason = "Sign in to your own ChatGPT in Settings › Models to use this model"
  static let overCapReason = "Over your monthly OpenRouter limit"

  public static func providerName(_ provider: String) -> String {
    ["openai": "OpenAI", "anthropic": "Anthropic", "openrouter": "OpenRouter", "google": "Google", "xai": "xAI"][provider] ?? provider
  }

  init(_ offer: ModelOffer, inUse: Bool, workspace: Bool, includedReason: String?) {
    id = offer.ref
    label = offer.name
    group = !offer.visible ? .older : offer.custom ? .custom : offer.isPaid ? .paid : .included
    groupTitle = group == .custom ? offer.group ?? Group.custom.title : group.title
    switch offer.tier {
    case "fast": tier = "Fast"
    case "strongest": tier = "Strongest"
    default: tier = nil
    }
    lab = offer.lab
    providerName = offer.custom ? offer.group ?? Self.providerName(offer.ref.provider) : Self.providerName(offer.ref.provider)
    detail = [offer.isPaid ? ModelMeasure.evidence(intelligence: offer.intelligence, speed: offer.tokensPerSecond) : nil,
              offer.isPaid ? offer.lab : nil, ModelMeasure.context(offer.contextWindow), offer.readsPhotos ? "photos" : nil]
      .compactMap { $0 }.joined(separator: " · ")
    let metered = offer.isPaid || offer.custom
    price = ModelPrice(payPerUse: metered, input: offer.inputPrice, output: offer.outputPrice, cacheRead: offer.cacheReadPrice)
    rank = Rank(price: metered ? (offer.inputPrice.flatMap { input in offer.outputPrice.map { input + $0 } } ?? .infinity) : 0,
                context: offer.contextWindow ?? -1, intelligence: offer.isPaid ? offer.intelligence : nil,
                speed: offer.isPaid ? offer.tokensPerSecond : nil)
    disabled = if offer.needsSignIn && !metered { Self.signInReason }
      else if workspace && offer.custom { "Not for background jobs: they can’t use one person’s provider" }
      else if workspace && offer.isPaid { "Not for background jobs: they can’t use one person’s OpenRouter key" }
      else if workspace { nil }
      else if let includedReason, !metered { includedReason }
      else if offer.overCap { Self.overCapReason }
      else { nil }
    self.inUse = inUse
  }

  init(gone ref: ModelRef) {
    id = ref
    label = ref.model
    group = .unavailable
    groupTitle = Group.unavailable.title
    tier = nil
    lab = nil
    providerName = Self.providerName(ref.provider)
    detail = ""
    price = .unknown
    disabled = "This model is no longer offered. Choose another."
    inUse = true
    rank = Rank()
  }

  func listed() -> ModelEntry {
    var entry = self
    entry.group = .listed
    entry.groupTitle = Group.listed.title
    return entry
  }

  func matches(_ terms: [String]) -> Bool {
    let words = [label, id.model, id.provider, providerName, lab ?? "", group.title, tier ?? ""].joined(separator: " ").lowercased()
    return terms.allSatisfy(words.contains)
  }
}

extension ModelsSnapshot {
  public func entries(current: [ModelRef?] = [], workspace: Bool = false, excluding: Set<ModelRef> = [],
                      includedReason: String? = nil) -> [ModelEntry] {
    let inUse = Set(current.compactMap { $0 })
    var seen = excluding
    var entries: [ModelEntry] = []
    for offer in models where !seen.contains(offer.ref) {
      guard offer.visible || offer.older || inUse.contains(offer.ref) else { continue }
      seen.insert(offer.ref)
      entries.append(ModelEntry(offer, inUse: inUse.contains(offer.ref), workspace: workspace, includedReason: includedReason))
    }
    for ref in current.compactMap({ $0 }) where seen.insert(ref).inserted { entries.append(ModelEntry(gone: ref)) }
    return entries
  }
}

extension ModelsSnapshot {
  public func otherEntries(than ref: ModelRef?) -> [ModelEntry] {
    let usable = Set(models.filter { $0.visible && !$0.overCap && $0.ref != ref }.map(\.ref))
    let entries = self.entries().filter { usable.contains($0.id) }
    let listed = (fallback?.models ?? []).filter(\.available).compactMap { model in entries.first { $0.id == model.id } }
    let others = entries.filter { entry in !listed.contains { $0.id == entry.id } }
    return listed.map { $0.listed() } + others
  }
}

public enum ModelSort: String, CaseIterable, Identifiable, Sendable {
  case recommended, intelligence, speed, cheapest, context
  public var id: Self { self }
  public var title: String {
    switch self {
    case .recommended: "Recommended"
    case .intelligence: "Smartest"
    case .speed: "Fastest"
    case .cheapest: "Cheapest"
    case .context: "Largest context"
    }
  }

  public static func offered(for entries: [ModelEntry]) -> [ModelSort] {
    hasMeasurements(entries) ? allCases : allCases.filter { $0 != .intelligence && $0 != .speed }
  }

  public static func hasMeasurements(_ entries: [ModelEntry]) -> Bool {
    entries.contains { $0.rank.intelligence != nil || $0.rank.speed != nil }
  }

  func sorted(_ entries: [ModelEntry]) -> [ModelEntry] {
    switch self {
    case .recommended: entries
    case .cheapest: entries.sorted { $0.rank.price < $1.rank.price }
    case .context: entries.sorted { $0.rank.context > $1.rank.context }
    case .intelligence: entries.sorted { ($0.rank.intelligence ?? -1) > ($1.rank.intelligence ?? -1) }
    case .speed: entries.sorted { ($0.rank.speed ?? -1) > ($1.rank.speed ?? -1) }
    }
  }
}

public struct ModelGroup: Equatable, Identifiable, Sendable {
  public let id: String
  public let title: String
  public let entries: [ModelEntry]

  public static func arrange(_ entries: [ModelEntry], search: String, sort: ModelSort) -> [ModelGroup] {
    let terms = search.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
    let shown = entries.filter { terms.isEmpty ? $0.group != .older || $0.inUse : $0.matches(terms) }
    return ModelEntry.Group.allCases.flatMap { group in
      let inGroup = shown.filter { $0.group == group }
      var titles: [String] = []
      for entry in inGroup where !titles.contains(entry.groupTitle) { titles.append(entry.groupTitle) }
      return titles.map { title in
        ModelGroup(id: "\(group.rawValue)/\(title)", title: title, entries: sort.sorted(inGroup.filter { $0.groupTitle == title }))
      }
    }
  }
}
