import Foundation

public enum GrantExpiry: String, CaseIterable, Sendable {
  case days30 = "30d", days90 = "90d", untilRevoked = "none"

  public var words: String {
    switch self {
    case .days30: "30 days"
    case .days90: "90 days"
    case .untilRevoked: "Until you revoke it"
    }
  }

  var days: Double? {
    switch self {
    case .days30: 30
    case .days90: 90
    case .untilRevoked: nil
    }
  }

  func matches(_ granted: Granted, now: Date) -> Bool {
    guard let days, let expiresAt = granted.expiresAt else { return self == .untilRevoked && granted.expiresAt == nil }
    return abs(expiresAt.timeIntervalSince(now) - days * 86_400) < 2 * 86_400
  }
}

public enum GrantScope: String, CaseIterable, Sendable {
  case bot, account

  public var words: String { self == .bot ? "This bot" : "All my bots" }
}

public struct GrantChoice: Equatable, Sendable {
  public let expiry: GrantExpiry
  public let scope: GrantScope

  public init(expiry: GrantExpiry, scope: GrantScope) {
    self.expiry = expiry
    self.scope = scope
  }
}

public struct Granted: Equatable, Sendable {
  public let expiresAt: Date?
  public let capabilityIds: [String]
  public let live: Bool
  public let revoked: Bool

  public init(expiresAt: Date?, capabilityIds: [String], live: Bool = true, revoked: Bool = false) {
    self.expiresAt = expiresAt
    self.capabilityIds = capabilityIds
    self.live = live
    self.revoked = revoked
  }
}

public struct GrantOffer: Equatable, Sendable {
  public enum Sink: String, Sendable { case read = "net.read", send = "net.send" }

  public let sink: Sink
  public let hosts: [String]
  public let recipients: [String]
  public let methods: [String]
  public let pathPrefix: String?
  public let allowQuery: Bool?
  public let tools: [String]
  public let maxBytes: Int?
  public let privateData: Bool
  public let expiries: [GrantExpiry]
  public let defaultExpiry: GrantExpiry?

  public var destinations: [String] { recipients + hosts }
  public var to: String { destinations.joined(separator: ", ") }
  public var crossing: String { "\(sink == .read ? "read from" : "send to") \(to)" }
  public var sinkWords: String { sink == .read ? "Read" : recipients.isEmpty ? "Send" : "Send email" }
  public var dataWords: String { privateData ? "Private data" : "Public data" }

  public var leaves: String {
    guard sink == .send, !recipients.isEmpty else { return "A web request to \(to)" }
    let emails = "\(recipients.count == 1 ? "1 email" : "\(recipients.count) emails") to \(recipients.joined(separator: ", "))"
    return hosts.isEmpty ? emails : "\(emails), and a web request to \(hosts.joined(separator: ", "))"
  }

  public var preview: String {
    let request = "A \(shownMethods.joined(separator: "/")) request to \(hosts.joined(separator: ", "))"
    if sink == .read { return "\(request), including everything in its address." }
    guard !recipients.isEmpty else { return "\(request), with its body." }
    let email = "An email to \(recipients.joined(separator: ", ")), with what this command puts in it."
    return hosts.isEmpty ? email : "\(email) \(request), with its body."
  }

  public var limits: [TrustRow] {
    var found: [TrustRow] = []
    if !hosts.isEmpty { found.append(TrustRow(name: "Method", words: shownMethods.joined(separator: ", "))) }
    if let pathPrefix { found.append(TrustRow(name: "Path", words: pathPrefix)) }
    if allowQuery == true { found.append(TrustRow(name: "Address", words: "Any query is allowed")) }
    if !tools.isEmpty { found.append(TrustRow(name: "Tool", words: tools.joined(separator: ", "))) }
    if let maxBytes { found.append(TrustRow(name: "Size", words: "At most \(maxBytes.formatted(.number)) bytes")) }
    return found
  }

  private var shownMethods: [String] { methods.isEmpty ? [sink == .read ? "GET" : "POST"] : methods }
}

extension GrantOffer {
  static let hostLimit = 3

  init?(_ value: Any?) {
    guard let offer = value as? [String: Any], TrustShape.only(offer, ["sink", "scope", "dataClass", "expiry", "expiries"]),
          let sink = JSON.string(offer["sink"]).flatMap(Sink.init(rawValue:)), let scope = offer["scope"] as? [String: Any],
          let data = JSON.string(offer["dataClass"]), ["private", "public"].contains(data) else { return nil }
    let allowed = sink == .read ? ["hosts", "methods", "pathPrefix", "allowQuery", "tools"] : ["recipients", "hosts", "methods", "pathPrefix", "maxBytes"]
    guard TrustShape.only(scope, allowed),
          let hosts = TrustShape.texts(scope["hosts"], where: TrustShape.isHost), hosts.count <= Self.hostLimit,
          let recipients = TrustShape.texts(scope["recipients"], where: TrustShape.isRecipient), !hosts.isEmpty || !recipients.isEmpty,
          let tools = TrustShape.texts(scope["tools"], where: TrustShape.isPlain),
          let methods = TrustShape.texts(scope["methods"], where: { ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "SEND"].contains($0) }) else { return nil }
    let reads = Set(methods).isSubset(of: ["GET", "HEAD"]) && !methods.isEmpty
    let typedPost = !tools.isEmpty && !methods.isEmpty && Set(methods).isSubset(of: ["GET", "HEAD", "POST"])
    if sink == .read { guard reads || typedPost else { return nil } } else { guard Set(methods).isDisjoint(with: ["GET", "HEAD"]) else { return nil } }
    if scope["pathPrefix"] != nil {
      guard let path = JSON.string(scope["pathPrefix"]), path.hasPrefix("/"), path.count <= 200, TrustShape.isPlain(path) else { return nil }
    }
    if scope["allowQuery"] != nil { guard scope["allowQuery"] is Bool else { return nil } }
    if scope["maxBytes"] != nil { guard JSON.count(scope["maxBytes"]) != nil else { return nil } }
    guard let listed = TrustShape.texts(offer["expiries"], where: { GrantExpiry(rawValue: $0) != nil }) else { return nil }
    let proposed = JSON.string(offer["expiry"]).flatMap(GrantExpiry.init(rawValue:))
    if offer["expiry"] != nil { guard proposed != nil else { return nil } }
    self.sink = sink
    self.hosts = hosts
    self.recipients = recipients
    self.methods = methods
    self.tools = tools
    pathPrefix = JSON.string(scope["pathPrefix"])
    allowQuery = scope["allowQuery"] as? Bool
    maxBytes = JSON.count(scope["maxBytes"])
    privateData = data == "private"
    let choices = listed.isEmpty ? [proposed].compactMap { $0 } : listed.compactMap(GrantExpiry.init(rawValue:))
    let offered = sink == .read && !reads ? [] : choices
    expiries = offered
    defaultExpiry = proposed.flatMap { offered.contains($0) ? $0 : nil } ?? offered.first
  }
}
