import Foundation
import Observation

public struct WebSearchSettings: Equatable, Sendable, Decodable {
  public struct Treg: Equatable, Sendable, Decodable {
    public let connected: Bool
    public let enabled: Bool
    public let readable: Bool?
    public let last4: String?
    var saved: SavedKey { SavedKey(connected: connected, readable: readable == true, last4: last4) }
  }

  public let treg: Treg?
  public struct Setup: Equatable, Sendable, Decodable {
    public let steps: [String]
    public let cost: String
    public let linkLabel: String
    let keysUrl: String
    public var link: URL? { ServiceLink.https(keysUrl) }
  }
  struct Budget: Equatable, Sendable, Decodable { let spentMicros: Double; let capMicros: Double? }

  public let connected: Bool
  public let usingHouseholdKey: Bool
  public let storage: Bool
  public let label: String
  public let price: String
  public let setup: Setup
  let provider: String
  let readable: Bool?
  let last4: String?
  let budget: Budget
  var householdCanUse: Bool? = nil

  var saved: SavedKey { SavedKey(connected: connected, readable: readable ?? false, last4: last4) }

  public var tone: ServiceTone {
    if usingHouseholdKey && !connected { return .online }
    if !connected { return .off }
    return readable == false ? .attention : .online
  }

  public var status: String {
    if usingHouseholdKey && !connected { return "Searching on the household’s shared key until you add your own." }
    if !connected { return "Add a key to use this provider." }
    if readable == false { return "Your saved key can’t be read. Remove it and add it again." }
    return "Key ending \(last4 ?? "····"). Only your requests use it."
  }

  public var spent: String {
    let spent = UsageWords.money(budget.spentMicros)
    return budget.capMicros.map { "\(spent) of \(UsageWords.money($0)) this month" } ?? "\(spent) this month, no limit"
  }

  public var tool: ToolStatus {
    if treg?.enabled == true && treg?.readable == true { return ToolStatus(value: "Treg on") }
    if !connected { return ToolStatus(value: "Not set up", help: "Add a search provider key.") }
    if readable == false { return ToolStatus(value: "Can’t read the key", help: "Remove it and add it again.") }
    return ToolStatus(value: "Key ending \(last4 ?? "····")")
  }
}

public struct ToolStatus: Equatable, Sendable {
  public let value: String
  public var help: String?
}

public enum ServiceLink {
  public static func https(_ text: String) -> URL? {
    guard let parts = URLComponents(string: text), parts.scheme == "https", parts.host?.isEmpty == false else { return nil }
    return parts.url
  }
}

@MainActor @Observable
public final class WebSearchStore {
  public enum Key {
    public static let saveTreg = "treg-key"
    public static let removeTreg = "treg-remove"
    public static let toggleTreg = "treg-toggle"
    public static let save = "key"
    public static let remove = "remove"
  }

  public let page: ServicePage<WebSearchSettings>
  public var value: WebSearchSettings? { page.value }

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: "/api/v1/web-search", unreadable: "Couldn’t load your web search settings", decode: ServiceEnvelope<WebSearchSettings>.decode)
  }

  @discardableResult public func save(_ key: SecretText) async -> Bool {
    guard let provider = value?.provider else { return false }
    let ending = key.ending
    return await page.change(Key.save, .service("/api/v1/web-search/key", ["provider": provider, "key": key.value])) { $1.saved.landed(ending, since: $0.saved) }
  }

  @discardableResult public func saveTreg(_ key: SecretText) async -> Bool {
    let ending = key.ending
    return await page.change(Key.saveTreg, .service("/api/v1/web-search/key", ["provider": "treg", "key": key.value])) {
      $1.treg?.saved.landed(ending, since: $0.treg?.saved ?? SavedKey()) == true
    }
  }

  @discardableResult public func toggleTreg(_ enabled: Bool) async -> Bool {
    struct Change: Encodable { let provider = "treg"; let enabled: Bool }
    return await page.change(Key.toggleTreg, .service("/api/v1/web-search/key", Change(enabled: enabled))) { _, now in now.treg?.enabled == enabled }
  }

  @discardableResult public func removeTreg() async -> Bool {
    return await page.change(Key.removeTreg, .service("/api/v1/web-search/key/remove", ["provider": "treg"])) { _, now in now.treg?.connected == false }
  }

  @discardableResult public func remove() async -> Bool {
    guard let provider = value?.provider else { return false }
    return await page.change(Key.remove, .service("/api/v1/web-search/key/remove", ["provider": provider])) { !$1.connected }
  }
}
