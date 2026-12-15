import Foundation
import Observation

public struct CustomProvider: Equatable, Identifiable, Sendable, Decodable {
  public struct Key: Equatable, Sendable, Decodable { let last4: String; let readable: Bool; let updated: Double }
  public struct Model: Equatable, Identifiable, Sendable, Decodable {
    public let id: String
    public let enabled: Bool
  }
  public let id: String
  public let name: String
  public let mine: Bool
  public let filter: [String]
  public let models: [Model]
  let baseUrl: String?
  let reachVia: String?
  let keyless: Bool?
  let key: Key?
  let fetched: Double?
  var householdCanUse: Bool? = nil

  public var isKeyless: Bool { keyless ?? false }
  public var filterText: String { filter.joined(separator: ", ") }
  public var filterSentence: String { filter.isEmpty ? "Offers every model the server lists." : "Offers only \(filterText)." }

  public var status: String {
    guard mine else { return "\(models.filter(\.enabled).count) models in pickers" }
    let via = reachVia.flatMap { $0.isEmpty ? nil : " through \($0)" } ?? ""
    return "\(baseUrl ?? "")\(via) · \(models.count) models"
  }

  public var keyStatus: String {
    guard let key else { return "None saved." }
    return key.readable ? "Saved, ending \(key.last4)." : "Saved but unreadable. Remove the provider and add it again."
  }

  public var rows: [PickerRow] { models.map { PickerRow(id: $0.id, label: $0.id, on: $0.enabled) } }

  public var removeMessage: String {
    (isKeyless ? "" : "The saved key is deleted. ")
      + "Bots and chats set to its models stop working for you, and for anyone using it through the household. Nothing switches to another model."
  }
}

public struct CustomProviders: Equatable, Sendable {
  public let providers: [CustomProvider]
  public let limit: Int
  public let storage: Bool

  public var mine: [CustomProvider] { providers.filter(\.mine) }
  public var canAdd: Bool { mine.count < limit }
  public func provider(_ id: String) -> CustomProvider? { providers.first { $0.id == id } }

  static func decode(_ body: Data) -> CustomProviders? {
    struct Wire: Decodable { let providers: Lenient<CustomProvider>; let limit: Int; let storage: Bool }
    return ServiceEnvelope<Wire>.decode(body).map { CustomProviders(providers: $0.providers.rows, limit: $0.limit, storage: $0.storage) }
  }
}

public struct CustomProviderDraft: Equatable, Sendable {
  public enum Preset: String, Sendable, Identifiable {
    case ollama, compatible
    public var id: String { rawValue }
  }
  public let preset: Preset
  public var name: String
  public var address = ""
  public var filter = ""
  public var reachVia = ""
  public var models = ""

  public init(_ preset: Preset) {
    self.preset = preset
    name = preset == .ollama ? "Ollama" : ""
  }

  public func isReady(hasKey: Bool) -> Bool {
    !Self.trimmed(name).isEmpty && !Self.trimmed(address).isEmpty && (preset == .ollama || hasKey)
  }

  static let ollamaKey = "ollama"

  var baseURL: String {
    guard preset == .ollama else { return Self.trimmed(address) }
    var base = Self.trimmed(address)
    while base.hasSuffix("/") { base.removeLast() }
    if base.hasSuffix("/v1") { base.removeLast(3) }
    return base + "/v1"
  }

  var trimmedName: String { Self.trimmed(name) }

  fileprivate func body(_ key: SecretText) -> CustomProviderBody {
    let typed = models.split { $0.isWhitespace || $0 == "," }.map(String.init)
    return CustomProviderBody(name: trimmedName, baseUrl: baseURL, key: preset == .ollama ? Self.ollamaKey : key.value,
                              filter: preset == .ollama ? "" : filter, reachVia: Self.trimmed(reachVia), models: typed.isEmpty ? nil : typed)
  }

  private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}

private struct CustomProviderBody: Encodable {
  let name: String
  let baseUrl: String
  let key: String
  let filter: String
  let reachVia: String
  let models: [String]?
}

@MainActor @Observable
public final class CustomProvidersStore {
  public enum Key {
    public static let create = "create"
    public static func test(_ id: String) -> String { "refresh:\(id)" }
    public static func filter(_ id: String) -> String { "filter:\(id)" }
    public static func add(_ id: String) -> String { "add:\(id)" }
    public static func remove(_ id: String) -> String { "remove:\(id)" }
    public static func model(_ id: String, _ model: String) -> String { "model:\(id):\(model)" }
  }
  public enum TestResult: Equatable, Sendable { case reached(String), failed(String) }

  public static let filterHelp = "Model ids, or a prefix ending in /*, separated by commas. Only matching models are listed, and a call to any other model is refused. Leave it empty to allow every model."

  public let page: ServicePage<CustomProviders>
  public private(set) var testing = false
  public var value: CustomProviders? { page.value }
  private let account: ServiceAccount
  private var tests = 0
  private static let root = "/api/v1/providers/custom"

  init(_ account: ServiceAccount) {
    self.account = account
    page = ServicePage(account: account, path: Self.root, unreadable: "Couldn’t load your other providers", decode: CustomProviders.decode)
  }

  func suspend() { page.suspend(); tests &+= 1; testing = false }

  public func test(_ draft: CustomProviderDraft, key: SecretText) async -> TestResult? {
    struct Tested: Decodable { let count: Int; let models: [String]; let url: String }
    guard !testing, account.isCurrent(), let request = PreferenceRequest.service("\(Self.root)/test", draft.body(key)) else { return nil }
    tests &+= 1
    let started = tests
    testing = true
    defer { if tests == started { testing = false } }
    let reply: ChangeReply<Tested> = await request.changeReply(account.http, address: account.address, cookie: account.cookie,
                                                              unreadable: "Could not read Botroom's response. Check again.", decode: ServiceEnvelope<Tested>.decode)
    guard tests == started, account.isCurrent() else { return nil }
    switch reply {
    case .value(let tested):
      let match = tested.models.count != tested.count ? "; \(tested.models.count) match your filter" : ""
      let like = tested.models.isEmpty ? "" : ", like \(tested.models.prefix(3).joined(separator: ", "))"
      return .reached("Reached \(tested.url). It lists \(tested.count) models\(match)\(like).")
    case .signedOut: account.onSignedOut(); return nil
    case .refused(let message), .lost(let message): return .failed(message)
    }
  }

  @discardableResult public func create(_ draft: CustomProviderDraft, key: SecretText) async -> Bool {
    let name = draft.trimmedName.lowercased()
    return await change(Key.create, .service(Self.root, draft.body(key))) { before, now in
      let old = Set(before.providers.map(\.id))
      return now.mine.contains { !old.contains($0.id) && $0.name.lowercased() == name }
    }
  }

  @discardableResult public func testConnection(_ id: String) async -> Bool {
    await change(Key.test(id), .service("\(path(id))/refresh")) { before, now in
      now.provider(id).map { $0.fetched != nil && $0.fetched != before.provider(id)?.fetched } ?? false
    }
  }

  @discardableResult public func setFilter(_ id: String, _ filter: String) async -> Bool {
    let wanted = filter.split { $0 == "," || $0.isWhitespace }.map(String.init)
    return await change(Key.filter(id), .service("\(path(id))/filter", ["filter": filter])) { _, now in
      now.provider(id).map { Set($0.filter) == Set(wanted) } ?? false
    }
  }

  @discardableResult public func addModel(_ id: String, _ model: String) async -> Bool {
    let model = model.trimmingCharacters(in: .whitespacesAndNewlines)
    return await change(Key.add(id), .service("\(path(id))/models", ["model": model])) { before, now in
      let had = before.provider(id)?.models.contains { $0.id == model } ?? false
      return !had && now.provider(id)?.models.contains { $0.id == model } == true
    }
  }

  @discardableResult public func show(_ id: String, _ model: String, _ on: Bool) async -> Bool {
    struct Body: Encodable { let model: String; let enabled: Bool }
    return await change(Key.model(id, model), .service("\(path(id))/models/enabled", Body(model: model, enabled: on))) { _, now in
      now.provider(id)?.models.first { $0.id == model }?.enabled == on
    }
  }

  @discardableResult public func remove(_ id: String) async -> Bool {
    await change(Key.remove(id), .service("\(path(id))/remove")) { _, now in now.provider(id) == nil }
  }

  private func path(_ id: String) -> String { "\(Self.root)/\(PreferenceRequest.part(id))" }

  private func change(_ key: String, _ request: PreferenceRequest?, landed: @escaping (CustomProviders, CustomProviders) -> Bool) async -> Bool {
    await page.change(key, request, decode: { _ in true }, adopt: { _ in nil }, landed: landed) != nil
  }
}
