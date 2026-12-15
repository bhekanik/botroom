import Foundation

public struct ModelRef: Hashable, Codable, Sendable {
  public let provider: String
  public let model: String
  public init(provider: String, model: String) { self.provider = provider; self.model = model }
}

public enum BackgroundJob: String, CaseIterable, Hashable, Sendable { case dream, understanding }

public struct ModelOffer: Equatable, Sendable {
  let ref: ModelRef
  let name: String
  let group: String?
  let lab: String?
  let tier: String?
  let older: Bool
  let visible: Bool
  let payPerUse: Bool
  let overCap: Bool
  let needsSignIn: Bool
  let custom: Bool
  let curated: Bool
  let readsPhotos: Bool
  let contextWindow: Double?
  let intelligence: Double?
  let tokensPerSecond: Double?
  let inputPrice: Double?
  let outputPrice: Double?
  let cacheReadPrice: Double?

  var isSubscription: Bool { !custom && !isPaid }
  var isPaid: Bool { (payPerUse || ref.provider == "openrouter") && !custom }
}

public struct ModelsSnapshot: Equatable, Sendable {
  public enum Elsewhere: String, Sendable { case route, list }
  public enum Skip: String, Sendable {
    case noKey = "no_key", notOffered = "not_offered", images, cap, overallCap = "overall_cap"
  }
  public struct NewBot: Equatable, Sendable {
    public let chosen: ModelRef?
    public let using: String?
    public let unavailable: Bool
    public let elsewhere: Elsewhere?
    public let revision: Int
  }
  public struct Background: Equatable, Sendable {
    public let chosen: ModelRef?
    public let using: String?
    public let skip: Skip?
    public let revision: Int
  }
  public struct Picker: Equatable, Sendable {
    public let show: Set<String>
    public let hide: Set<String>
    public let revision: Int
  }
  public struct FallbackModel: Equatable, Identifiable, Sendable {
    public let id: ModelRef
    public let name: String
    public let payPerUse: Bool
    public let available: Bool
  }
  public struct Fallback: Equatable, Sendable {
    public let models: [FallbackModel]
    public let revision: Int
    public let limit: Int
    public let maxAttempts: Int
    public let sameModel: SameModel?
  }
  public struct SameModel: Equatable, Sendable {
    public let enabled: Bool
    public let revision: Int
  }
  public struct Chat: Equatable, Sendable {
    public let override: ModelRef?
    public let effective: ModelRef?
    public let revision: Int
  }

  public let owner: Bool
  public let models: [ModelOffer]
  public let newBot: NewBot?
  public let picker: Picker?
  public let background: [BackgroundJob: Background]
  public let ownSubscription: Bool
  public let fallback: Fallback?
  public let hasDoctor: Bool
  public let chats: [String: Chat]

  public func name(of ref: ModelRef) -> String {
    models.first { $0.ref == ref }?.name ?? ref.model
  }

  public func dataNote(for ref: ModelRef) -> String? {
    sentNote(for: ref).map { "\($0) Pay per use, from your OpenRouter key." }
  }

  public func sentNote(for ref: ModelRef) -> String? {
    guard ref.provider == "openrouter" else { return nil }
    return "Your messages to this bot are sent to OpenRouter and \(lab(of: ref))."
  }

  private func lab(of ref: ModelRef) -> String {
    if let known = models.first(where: { $0.ref == ref })?.lab { return known }
    let prefix = ref.model.split(separator: "/", omittingEmptySubsequences: false).first.map(String.init) ?? ""
    let labs = ["anthropic": "Anthropic", "google": "Google", "openai": "OpenAI", "x-ai": "xAI", "meta": "Meta",
                "mistralai": "Mistral", "deepseek": "DeepSeek"]
    return labs[prefix] ?? (prefix.isEmpty ? "the model’s provider" : prefix)
  }
}

extension ModelsSnapshot {
  static func decode(_ body: Data) -> ModelsSnapshot? {
    guard let root = try? JSONDecoder().decode(Wire.self, from: body).data else { return nil }
    return ModelsSnapshot(
      owner: root.viewer?.owner ?? true,
      models: (root.models?.rows ?? []).compactMap(\.offer),
      newBot: root.modelSettings?.jobs.new_bot.row,
      picker: root.modelSettings?.picker?.row,
      background: Dictionary(uniqueKeysWithValues: BackgroundJob.allCases.compactMap { job in
        root.backgroundModels?.entry(job).map { (job, $0.row) }
      }),
      ownSubscription: root.backgroundModels?.subscription ?? false,
      fallback: root.modelFallback?.row,
      hasDoctor: root.doctorSettings != nil,
      chats: Dictionary((root.chats?.rows ?? []).compactMap { chat in chat.conversationModel.map { (chat.id, $0.row) } },
                        uniquingKeysWith: { first, _ in first }))
  }

  private struct Lossy<Row: Decodable>: Decodable {
    let rows: [Row]
    private struct Attempt: Decodable {
      let row: Row?
      init(from decoder: Decoder) throws { row = try? Row(from: decoder) }
    }
    init(from decoder: Decoder) throws { rows = try [Attempt](from: decoder).compactMap(\.row) }
  }
  private struct Wire: Decodable { let data: Root }
  private struct Present: Decodable { init(from decoder: Decoder) throws {} }
  private struct Viewer: Decodable { let owner: Bool? }
  private struct Root: Decodable {
    let viewer: Viewer?
    let models: Lossy<Offer>?
    let chats: Lossy<ChatRow>?
    let modelSettings: Settings?
    let backgroundModels: BackgroundRows?
    let modelFallback: FallbackRow?
    let doctorSettings: Present?
    enum CodingKeys: CodingKey { case viewer, models, chats, modelSettings, backgroundModels, modelFallback, doctorSettings, bots }
    init(from decoder: Decoder) throws {
      let fields = try decoder.container(keyedBy: CodingKeys.self)
      guard fields.contains(.bots) else { throw DecodingError.keyNotFound(CodingKeys.bots, .init(codingPath: [], debugDescription: "Not a workspace.")) }
      viewer = try? fields.decodeIfPresent(Viewer.self, forKey: .viewer)
      models = try? fields.decodeIfPresent(Lossy<Offer>.self, forKey: .models)
      chats = try? fields.decodeIfPresent(Lossy<ChatRow>.self, forKey: .chats)
      modelSettings = try? fields.decodeIfPresent(Settings.self, forKey: .modelSettings)
      backgroundModels = try? fields.decodeIfPresent(BackgroundRows.self, forKey: .backgroundModels)
      modelFallback = try? fields.decodeIfPresent(FallbackRow.self, forKey: .modelFallback)
      doctorSettings = try? fields.decodeIfPresent(Present.self, forKey: .doctorSettings)
    }
  }
  private struct Offer: Decodable {
    struct Price: Decodable { let input: Double?; let output: Double?; let cacheRead: Double? }
    let provider: String
    let id: String
    let name: String?
    let group: String?
    let lab: String?
    let tier: String?
    let older: Bool?
    let visible: Bool?
    let payPerUse: Bool?
    let overCap: Bool?
    let needsSignIn: Bool?
    let custom: Bool?
    let curated: Bool?
    let input: [String]?
    let contextWindow: Double?
    let intelligence: Double?
    let tokensPerSecond: Double?
    let price: Price?
    var offer: ModelOffer? {
      guard !provider.isEmpty, !id.isEmpty else { return nil }
      return ModelOffer(ref: ModelRef(provider: provider, model: id), name: name.flatMap { $0.isEmpty ? nil : $0 } ?? id, group: group, lab: lab, tier: tier,
                        older: older ?? false, visible: visible ?? true, payPerUse: payPerUse ?? false, overCap: overCap ?? false,
                        needsSignIn: needsSignIn ?? false, custom: custom ?? false, curated: curated ?? false, readsPhotos: input?.contains("image") ?? false,
                        contextWindow: contextWindow, intelligence: intelligence, tokensPerSecond: tokensPerSecond,
                        inputPrice: price?.input, outputPrice: price?.output, cacheReadPrice: price?.cacheRead)
    }
  }
  private struct Named: Decodable { let name: String? }
  private struct Settings: Decodable {
    struct Jobs: Decodable { let new_bot: Job }
    struct Job: Decodable {
      let chosen: ModelRef?
      let model: Named?
      let unavailable: Bool?
      let elsewhere: String?
      let revision: Int
      var row: NewBot {
        NewBot(chosen: chosen, using: model?.name, unavailable: unavailable ?? false,
               elsewhere: elsewhere.flatMap(Elsewhere.init(rawValue:)), revision: revision)
      }
    }
    struct Lists: Decodable {
      let show: [String]
      let hide: [String]
      let revision: Int
      var row: Picker { Picker(show: Set(show), hide: Set(hide), revision: revision) }
    }
    let jobs: Jobs
    let picker: Lists?
  }
  private struct BackgroundRows: Decodable {
    struct Entry: Decodable {
      let chosen: ModelRef?
      let model: Named?
      let skip: String?
      let revision: Int
      var row: Background {
        Background(chosen: chosen, using: model?.name, skip: skip.flatMap(Skip.init(rawValue:)), revision: revision)
      }
    }
    let subscription: Bool?
    let dream: Entry
    let understanding: Entry?
    func entry(_ job: BackgroundJob) -> Entry? {
      switch job { case .dream: dream; case .understanding: understanding }
    }
  }
  private struct FallbackRow: Decodable {
    struct Model: Decodable { let provider: String; let model: String; let name: String?; let payPerUse: Bool?; let available: Bool? }
    struct Same: Decodable { let enabled: Bool; let revision: Int }
    let models: Lossy<Model>?
    let revision: Int
    let limit: Int
    let maxAttempts: Int
    let sameModel: Same?
    var row: Fallback {
      Fallback(models: (models?.rows ?? []).map {
        FallbackModel(id: ModelRef(provider: $0.provider, model: $0.model), name: $0.name.flatMap { $0.isEmpty ? nil : $0 } ?? $0.model,
                      payPerUse: $0.payPerUse ?? false, available: $0.available ?? false)
      }, revision: revision, limit: limit, maxAttempts: maxAttempts, sameModel: sameModel.map { SameModel(enabled: $0.enabled, revision: $0.revision) })
    }
  }
  private struct ChatRow: Decodable {
    struct Model: Decodable {
      let override: ModelRef?
      let effective: ModelRef?
      let revision: Int
      var row: Chat { Chat(override: override, effective: effective, revision: revision) }
    }
    let id: String
    let conversationModel: Model?
  }
}
