import Foundation

public struct VaultSecret: Equatable, Identifiable, Sendable {
  public let name: String
  public let label: String
  public let fields: [CredentialAsk.Field]
  public let hosts: [String]
  public let programs: [String]
  public let botIds: [String]
  public let botNames: [String]
  public let allBots: Bool
  public let lastUsed: Date?
  public let readable: Bool
  let updated: Date?
  public var id: String { name }

  public var bots: String { allBots ? "All your bots, including new ones" : botNames.isEmpty ? "No bots" : botNames.joined(separator: ", ") }

  public var uses: String {
    let list = hosts + programs.map { "\($0) (program)" }
    return list.isEmpty ? "Nothing declared, so every use asks you" : list.joined(separator: ", ")
  }

  func sameScope(_ other: VaultSecret) -> Bool {
    Set(botIds) == Set(other.botIds) && allBots == other.allBots && Set(hosts) == Set(other.hosts) && Set(programs) == Set(other.programs) && fields == other.fields
  }
}

extension VaultSecret {
  init?(_ row: [String: Any]) {
    guard let name = JSON.string(row["name"]), let label = JSON.string(row["label"]), let use = row["use"] as? [String: Any], TrustShape.only(use, ["hosts", "commands"]),
          let hosts = TrustShape.texts(use["hosts"], where: TrustShape.isShown), let programs = TrustShape.texts(use["commands"], where: TrustShape.isShown),
          let listed = row["fields"] as? [Any], let fields = TrustShape.rows(listed)?.compactMap(Self.field), fields.count == listed.count, !fields.isEmpty,
          Set(fields.map(\.name)).count == fields.count, let botIds = TrustShape.texts(row["botIds"], where: { !$0.isEmpty }), let allBots = row["allBots"] as? Bool else { return nil }
    self.init(name: name, label: label, fields: fields, hosts: hosts, programs: programs, botIds: botIds, botNames: JSON.strings(row["botNames"]), allBots: allBots,
              lastUsed: JSON.date(row["lastUsed"]), readable: row["readable"] as? Bool ?? false, updated: JSON.date(row["updated"]))
  }

  private static func field(_ row: [String: Any]) -> CredentialAsk.Field? {
    guard let name = JSON.string(row["name"]), let label = JSON.string(row["label"]), TrustShape.isShown(label), let secret = row["secret"] as? Bool else { return nil }
    return CredentialAsk.Field(name: name, label: label, secret: secret, hint: nil)
  }
}

public struct VaultBot: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
}

public struct VaultSnapshot: Equatable, Sendable {
  public let available: Bool
  public let bots: [VaultBot]
  public let secrets: [VaultSecret]
  public let unreadable: Int
  let audit: [AuditEntry]
  private let replaced: [String: Int]

  static let jobSearch = "firecrawl_api_key"
  public var shown: [VaultSecret] { secrets.filter { $0.name != Self.jobSearch } }
  public func secret(_ name: String) -> VaultSecret? { secrets.first { $0.name == name } }
  func lastReplaced(_ name: String) -> Int { replaced[name] ?? 0 }

  public func choices(for secret: VaultSecret?) -> [VaultBot] {
    guard let secret else { return bots }
    let held = zip(secret.botIds, secret.botNames).map { VaultBot(id: $0, name: $1) }
    return bots + held.filter { bot in !bots.contains { $0.id == bot.id } }
  }
}

extension VaultSnapshot {
  static func decode(_ body: Data) -> VaultSnapshot? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any],
          let available = data["available"] as? Bool, let listed = data["secrets"] as? [Any] else { return nil }
    let secrets = listed.compactMap { ($0 as? [String: Any]).flatMap(VaultSecret.init) }
    let audit = JSON.objects(data["audit"])
    let replaced = audit.compactMap { row -> (String, Int)? in
      guard JSON.string(row["event"]) == "replaced", let name = JSON.string(row["name"]), let id = JSON.count(row["id"]) else { return nil }
      return (name, id)
    }
    return VaultSnapshot(available: available, bots: JSON.objects(data["bots"]).compactMap { row in
      JSON.string(row["id"]).flatMap { id in JSON.string(row["name"]).map { VaultBot(id: id, name: $0) } }
    }, secrets: secrets, unreadable: listed.count - secrets.count, audit: AuditEntry.vault(audit), replaced: Dictionary(replaced, uniquingKeysWith: max))
  }
}

public struct SecretUse: Equatable, Sendable {
  public var hosts: String
  public var programs: String
  public var botIds: Set<String>
  public var allBots: Bool

  public init(hosts: String = "", programs: String = "", botIds: Set<String> = [], allBots: Bool = false) {
    self.hosts = hosts
    self.programs = programs
    self.botIds = botIds
    self.allBots = allBots
  }

  public init(_ secret: VaultSecret) {
    self.init(hosts: secret.hosts.joined(separator: ", "), programs: secret.programs.joined(separator: ", "), botIds: Set(secret.botIds), allBots: secret.allBots)
  }

  var hostList: [String] { Self.split(hosts.lowercased()) }
  var programList: [String] { Self.split(programs) }

  public var problem: String? { (hostList + programList).contains { $0.contains { "*?".contains($0) } } ? "Wildcards are not supported." : nil }

  private static func split(_ text: String) -> [String] {
    var found: [String] = []
    for part in text.split(whereSeparator: { $0.isWhitespace || $0 == "," }).map(String.init) where !found.contains(part) { found.append(part) }
    return found
  }
}

public struct SecretDraft: Equatable, Sendable {
  public enum Kind: String, CaseIterable, Sendable {
    case key, login
    public var label: String { self == .key ? "Key or token" : "Login" }
  }

  public var label = ""
  public var typedName: String?
  public var purpose = ""
  public var kind = Kind.key
  public var use = SecretUse()

  public init() {}

  public static let labelLimit = 80, nameLimit = 48, purposeLimit = 300
  public var name: String { typedName ?? Self.name(from: label) }
  public var title: String { label.trimmingCharacters(in: .whitespacesAndNewlines) }

  public var fields: [CredentialAsk.Field] {
    switch kind {
    case .key: [CredentialAsk.Field(name: "value", label: "Value", secret: true, hint: nil)]
    case .login: [CredentialAsk.Field(name: "username", label: "Username", secret: false, hint: nil), CredentialAsk.Field(name: "password", label: "Password", secret: true, hint: nil)]
    }
  }

  public var nameProblem: String? {
    name.isEmpty || Self.isName(name) ? nil : "Start with a letter; use lowercase letters, digits and underscores."
  }

  public var isComplete: Bool { !title.isEmpty && Self.isName(name) && use.problem == nil }

  static func isName(_ name: String) -> Bool { name.range(of: "^[a-z][a-z0-9_]{0,47}$", options: .regularExpression) != nil }

  static func name(from label: String) -> String {
    let plain = String(String.UnicodeScalarView(label.decomposedStringWithCompatibilityMapping.unicodeScalars.filter { !(0x300...0x36f).contains($0.value) })).lowercased()
    let slug = plain.replacingOccurrences(of: "[^a-z0-9]+", with: "_", options: .regularExpression).trimmingCharacters(in: CharacterSet(charactersIn: "_"))
    guard let first = slug.first else { return "" }
    let named = String((first.isLetter ? slug : "secret_\(slug)").prefix(nameLimit))
    return named.replacingOccurrences(of: "_+$", with: "", options: .regularExpression)
  }
}
