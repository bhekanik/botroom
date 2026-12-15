import Foundation
import Observation

public struct JobSearchKey: Equatable, Sendable {
  public let available: Bool
  public let saved: Bool
  public let readable: Bool
  let field: String
  let updated: Double?

  static let name = "firecrawl_api_key"
  static let host = "api.firecrawl.dev"

  static func decode(_ body: Data) -> JobSearchKey? {
    struct Field: Decodable { let name: String }
    struct Secret: Decodable { let name: String; let readable: Bool?; let updated: Double?; let fields: [Field]? }
    struct Vault: Decodable { let available: Bool; let secrets: Lenient<Secret> }
    guard let vault = ServiceEnvelope<Vault>.decode(body) else { return nil }
    let secret = vault.secrets.rows.first { $0.name == name }
    return JobSearchKey(available: vault.available, saved: secret != nil, readable: secret?.readable ?? true,
                        field: secret?.fields?.first?.name ?? "value", updated: secret?.updated)
  }

  public func tone(household: Bool) -> ServiceTone { saved ? (readable ? .online : .attention) : household ? .online : .off }

  public func status(household: Bool) -> String {
    if saved { return readable ? "Saved. Your bots use it to search jobs and people." : "The saved key can’t be read. Replace it." }
    return household ? "Searching on the household’s shared key until you add your own."
      : "Not set up. A bot also asks for the key in the chat the first time it searches."
  }

  public func tool(household: Bool) -> ToolStatus {
    if saved { return ToolStatus(value: "Key saved") }
    return household ? ToolStatus(value: "Household key", help: "Searching on the household’s shared Firecrawl key until you add your own.")
      : ToolStatus(value: "Not set up", help: "Roles, hiring contacts and public context from Firecrawl. A bot asks for the key in the chat the first time it searches.")
  }
}

@MainActor @Observable
public final class JobSearchStore {
  public enum Key {
    public static let save = "key"
    public static let remove = "remove"
  }

  public static let help = "Job search looks up open roles, hiring contacts and public context on Firecrawl Alexandria. The key goes only to \(JobSearchKey.host), and bots use it without seeing it."
  public static let keysURL = URL(string: "https://www.firecrawl.dev/app/api-keys")!

  public let page: ServicePage<JobSearchKey>
  public var value: JobSearchKey? { page.value }
  private static let root = "/api/v1/vault/secrets"

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: "/api/v1/vault", unreadable: "Couldn’t load your key", decode: JobSearchKey.decode)
  }

  @discardableResult public func save(_ key: SecretText) async -> Bool {
    struct Use: Encodable { let hosts: [String]; let commands: [String] }
    struct Add: Encodable {
      let name = JobSearchKey.name, label = "Firecrawl API key", purpose = "Search roles, hiring contacts and public context"
      let use = Use(hosts: [JobSearchKey.host], commands: [])
      let botIds: [String] = [], allBots = true
      let values: [String: String]
      enum CodingKeys: CodingKey { case name, label, purpose, use, botIds, allBots, values }
    }
    struct Replace: Encodable { let values: [String: String] }
    guard let value else { return false }
    let request: PreferenceRequest? = value.saved
      ? .service("\(Self.root)/\(JobSearchKey.name)/replace", Replace(values: [value.field: key.value]))
      : .service(Self.root, Add(values: ["value": key.value]))
    return await page.change(Key.save, request) { $1.saved && $1.readable && ($1.updated != $0.updated || !$0.saved) }
  }

  @discardableResult public func remove() async -> Bool {
    await page.change(Key.remove, .service("\(Self.root)/\(JobSearchKey.name)/delete")) { !$1.saved }
  }
}
