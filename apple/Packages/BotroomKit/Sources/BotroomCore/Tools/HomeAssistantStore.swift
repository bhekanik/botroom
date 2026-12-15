import Foundation
import Observation

public struct HomeAssistantSettings: Equatable, Sendable, Decodable {
  public struct Setup: Equatable, Sendable, Decodable {
    public let steps: [String]
    let docsUrl: String
    public var link: URL? { ServiceLink.https(docsUrl) }
  }

  public let connected: Bool
  public let storage: Bool
  public let host: String?
  public let url: String?
  public let setup: Setup
  let readable: Bool?
  let last4: String?

  var saved: SavedKey { SavedKey(connected: connected, readable: readable ?? false, last4: last4) }

  public var tone: ServiceTone { !connected ? .off : readable == false ? .attention : .online }

  public var status: String {
    if !connected { return "Not set up. Bots can’t see or control your devices until you add it." }
    if readable == false { return "Your saved token can’t be read. Remove it and add it again." }
    return "Token ending \(last4 ?? "····"). Only your requests use it."
  }

  public var tool: ToolStatus {
    if !connected { return ToolStatus(value: "Not set up", help: "Bots can’t see or control your devices until you add your Home Assistant.") }
    if readable == false { return ToolStatus(value: "Can’t read the token", help: "Remove it and add it again.") }
    return ToolStatus(value: host ?? "Set up")
  }

  public static func tokenPage(_ address: String) -> URL? {
    guard var parts = URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)), parts.scheme?.lowercased() == "https",
          parts.host?.isEmpty == false, parts.user == nil, parts.password == nil else { return nil }
    parts.path = "/profile/security"
    parts.query = nil
    parts.fragment = nil
    return parts.url
  }

  static func host(of address: String) -> String? {
    URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { parts in
      parts.host.map { host in parts.port.map { "\(host):\($0)" } ?? host }?.lowercased()
    }
  }
}

@MainActor @Observable
public final class HomeAssistantStore {
  public enum Key {
    public static let connect = "connect"
    public static let remove = "remove"
  }

  public let page: ServicePage<HomeAssistantSettings>
  public var value: HomeAssistantSettings? { page.value }

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: "/api/v1/home-assistant", unreadable: "Couldn’t load your Home Assistant settings", decode: ServiceEnvelope<HomeAssistantSettings>.decode)
  }

  @discardableResult public func connect(_ address: String, token: SecretText) async -> Bool {
    let ending = token.ending, host = HomeAssistantSettings.host(of: address)
    return await page.change(Key.connect, .service("/api/v1/home-assistant/connect", ["url": address, "token": token.value])) { before, now in
      guard let shown = now.host?.lowercased(), shown == host || shown == host?.split(separator: ":").first.map(String.init) else { return false }
      return now.saved.landed(ending, since: before.host?.lowercased() == shown ? before.saved : SavedKey())
    }
  }

  @discardableResult public func remove() async -> Bool {
    await page.change(Key.remove, .service("/api/v1/home-assistant/remove")) { !$1.connected }
  }
}
