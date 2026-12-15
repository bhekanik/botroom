import Foundation

public struct Capability: Equatable, Identifiable, Sendable {
  public let id: String
  public let botId: String
  public let sink: String
  public let words: String?
  public let hosts: [String]
  public let recipients: [String]
  public let methods: [String]
  public let tools: [String]
  public let pathPrefix: String?
  public let address: String?
  public let allowQuery: Bool?
  public let maxBytes: Int?
  public let forOneTask: Bool
  public let dataClass: String
  public let expiresAt: Date?
  public let lastUsedAt: Date?
  public let isDescribed: Bool

  public static let allBots = "*"
  public var isEveryBot: Bool { botId == Self.allBots }
  public var destinations: [String] { recipients + hosts }
  public var to: String { destinations.joined(separator: ", ") }
  public var verb: String { words.map { "\(Self.sentence($0)) at" } ?? (sink == "net.read" ? "Read from" : "Send to") }
  public var name: String { "\(words.map { "\($0) at" } ?? (sink == "net.read" ? "read from" : "send to")) \(to)" }
  public var revoked: String { "Revoked · \(name)" }

  public var dataWords: String {
    switch dataClass {
    case "private": "Private"
    case "public": "Public"
    default: dataClass
    }
  }

  public var limits: [String] {
    [methods.isEmpty ? nil : methods.joined(separator: "/"), pathPrefix, address.map { "Only \($0)" },
     allowQuery == true ? "Any query is allowed" : nil, tools.isEmpty ? nil : "Tool \(tools.joined(separator: ", "))",
     maxBytes.map { "At most \($0.formatted(.number)) bytes" }, forOneTask ? "For one task" : nil].compactMap { $0 }
  }

  public func lasts(_ day: (Date) -> String) -> String { expiresAt.map { "Until \(day($0))" } ?? "Until you revoke it" }

  public func lastUsed(now: Date = .now) -> String {
    guard let lastUsedAt else { return "Not used yet" }
    let ago = LibraryFile.age(lastUsedAt, now: now)
    return ago == "now" ? "Last used just now" : "Last used \(ago) ago"
  }

  public var exit: BotReach.Exit { BotReach.Exit(sink: sink, destination: to, words: words) }

  static func sentence(_ text: String) -> String { text.prefix(1).uppercased() + text.dropFirst() }
}

extension Capability {
  private static let keys = ["hosts", "recipients", "methods", "tools", "pathPrefix", "address", "allowQuery", "maxBytes", "workItem"]

  init?(_ row: [String: Any]) {
    guard let id = JSON.string(row["id"]), let botId = JSON.string(row["botId"]), let sink = JSON.string(row["sink"]),
          let dataClass = JSON.string(row["dataClass"]), let scope = row["scope"] as? [String: Any] else { return nil }
    func texts(_ key: String) -> [String]? { scope[key] == nil ? [] : (scope[key] as? [String]).flatMap { $0.allSatisfy(TrustShape.isShown) ? $0 : nil } }
    func text(_ key: String) -> String? { JSON.string(scope[key]).flatMap { TrustShape.isShown($0) ? $0 : nil } }
    func readable(_ key: String, _ value: Any?) -> Bool { scope[key] == nil || value != nil }
    self.id = id
    self.botId = botId
    self.sink = sink
    self.dataClass = dataClass
    words = JSON.string(row["words"])
    hosts = texts("hosts") ?? []
    recipients = texts("recipients") ?? []
    methods = texts("methods") ?? []
    tools = texts("tools") ?? []
    pathPrefix = text("pathPrefix")
    address = text("address")
    allowQuery = scope["allowQuery"] as? Bool
    maxBytes = JSON.count(scope["maxBytes"])
    forOneTask = JSON.string(scope["workItem"]) != nil
    expiresAt = JSON.date(row["expiresAt"])
    lastUsedAt = JSON.date(row["lastUsedAt"])
    isDescribed = TrustShape.only(scope, Self.keys) && ["net.read", "net.send"].contains(sink) && ["private", "public"].contains(dataClass)
      && !(hosts + recipients).isEmpty && ["hosts", "recipients", "methods", "tools"].allSatisfy { texts($0) != nil }
      && readable("pathPrefix", pathPrefix) && readable("address", address) && readable("allowQuery", allowQuery) && readable("maxBytes", maxBytes)
      && readable("workItem", JSON.string(scope["workItem"])) && (row["expiresAt"] == nil || row["expiresAt"] is NSNull || expiresAt != nil)
  }
}

public struct CapabilityDraft: Equatable, Sendable {
  public enum Crossing: String, CaseIterable, Sendable {
    case read = "net.read", send = "net.send"
    public var words: String { self == .read ? "Read from a host (GET/HEAD)" : "Send to a recipient or host" }
  }

  public var botId: String
  public var crossing: Crossing = .read
  public var readsPrivate = true
  public var destination = ""
  public var scope: GrantScope = .bot
  public var picked: GrantExpiry?

  public init(botId: String) { self.botId = botId }

  public var privateData: Bool { crossing == .send || readsPrivate }
  public var dataWords: String { Self.data(privateData) }
  public static func data(_ privateData: Bool) -> String { privateData ? "Private data" : "Public data" }

  public var expiries: [GrantExpiry] { [.days30, .days90, .untilRevoked] }
  public var expiry: GrantExpiry { picked.flatMap { expiries.contains($0) ? $0 : nil } ?? (crossing == .read ? .days90 : .days30) }

  public var to: String { destination.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
  public var isRecipient: Bool { crossing == .send && TrustShape.isRecipient(to) }
  public var isValid: Bool { (scope == .account || !botId.isEmpty) && (TrustShape.isHost(to) || isRecipient) }
  public var methods: [String] { crossing == .read ? ["GET", "HEAD"] : isRecipient || to.contains("@") ? [] : ["POST"] }
  public var placeholder: String { crossing == .read ? "api.github.com" : "sam@example.com" }

  public var problem: String? {
    if scope == .bot && botId.isEmpty { return "Create a bot first, or grant access to all your bots." }
    return isValid ? nil : crossing == .read ? "Enter one exact host name, like api.github.com." : "Enter one email address or one exact host name."
  }

  func grant(now: Date = .now) -> CapabilityGrant? {
    guard isValid else { return nil }
    let ends = expiry.days.map { (now.timeIntervalSince1970 * 1000 + $0 * 86_400_000).rounded(.down) }
    return CapabilityGrant(botId: scope == .account ? Capability.allBots : botId, sink: crossing.rawValue,
                           hosts: isRecipient ? [] : [to], recipients: isRecipient ? [to] : [], methods: methods,
                           dataClass: privateData ? "private" : "public", expiresAt: ends.map { Int($0) })
  }
}

struct CapabilityGrant: Encodable, Equatable, Sendable {
  let botId: String
  let sink: String
  let hosts: [String]
  let recipients: [String]
  let methods: [String]
  let dataClass: String
  let expiresAt: Int?

  private enum Key: CodingKey { case botId, sink, scope, dataClass, expiresAt }
  private enum Scope: CodingKey { case hosts, recipients, methods }

  func encode(to encoder: Encoder) throws {
    var body = encoder.container(keyedBy: Key.self)
    try body.encode(botId, forKey: .botId)
    try body.encode(sink, forKey: .sink)
    try body.encode(dataClass, forKey: .dataClass)
    try body.encode(expiresAt, forKey: .expiresAt)
    var scope = body.nestedContainer(keyedBy: Scope.self, forKey: .scope)
    if recipients.isEmpty {
      try scope.encode(hosts, forKey: .hosts)
      try scope.encode(methods, forKey: .methods)
    } else {
      try scope.encode(recipients, forKey: .recipients)
    }
  }

  func made(_ capability: Capability) -> Bool {
    capability.isDescribed && sameCrossing(capability) && capability.botId == botId && capability.expiresAt.map { Int(($0.timeIntervalSince1970 * 1000).rounded()) } == expiresAt
  }

  private func sameCrossing(_ capability: Capability) -> Bool {
    capability.sink == sink && capability.dataClass == dataClass && capability.hosts == hosts && capability.recipients == recipients && capability.methods == methods
      && capability.tools.isEmpty && capability.pathPrefix == nil && capability.address == nil && capability.allowQuery == nil && capability.maxBytes == nil && !capability.forOneTask
  }
}
