import Foundation

public struct BotroomAddress: Hashable, Sendable, Codable {
  public let origin: URL

  public enum Problem: Error, Equatable, Sendable {
    case empty, notAnAddress, needsHTTPS
    case looksLikeEmail
  }

  public init(origin: URL) { self.origin = origin }

  public static func parse(_ typed: String, allowLoopbackHTTP: Bool = false) throws(Problem) -> BotroomAddress {
    let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { throw .empty }
    if !trimmed.contains("://"), trimmed.contains("@") { throw .looksLikeEmail }
    let withScheme = trimmed.contains("://") ? trimmed : "https://" + trimmed
    guard var parts = URLComponents(string: withScheme), let host = parts.host, !host.isEmpty, !host.contains(" ") else {
      throw .notAnAddress
    }
    let scheme = parts.scheme?.lowercased()
    let loopback = ["127.0.0.1", "localhost", "::1", "[::1]"].contains(host.lowercased())
    if scheme == "http" {
      guard allowLoopbackHTTP && loopback else { throw .needsHTTPS }
    } else if scheme != "https" {
      throw .notAnAddress
    }
    parts.path = ""
    parts.query = nil
    parts.fragment = nil
    parts.user = nil
    parts.password = nil
    parts.host = host.lowercased()
    parts.scheme = scheme
    guard let url = parts.url else { throw .notAnAddress }
    return BotroomAddress(origin: url)
  }

  public var originHeader: String {
    var text = origin.absoluteString
    while text.hasSuffix("/") { text.removeLast() }
    return text
  }

  public var host: String { origin.host() ?? originHeader }

  public var displayHost: String {
    if let port = origin.port { return "\(host):\(port)" }
    return host
  }

  public func url(_ path: String) -> URL {
    URL(string: originHeader + path)!
  }

  public var sessionCookieName: String {
    origin.scheme == "https" ? "__Secure-botroom.session_token" : "botroom.session_token"
  }
}
