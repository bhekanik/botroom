import Foundation

public struct SealedDocument: Equatable, Sendable {
  public let html: Data
  public let policy: String
  public let scripts: Bool

  public init?(html: Data, policy: String?) {
    guard let policy, let directives = Self.directives(policy), directives["sandbox"] != nil, directives["default-src"] == ["'none'"],
          directives["connect-src"].map({ $0 == ["'none'"] }) ?? true, directives["sandbox"]?.contains("allow-same-origin") == false,
          Self.reachesNothing(directives) else { return nil }
    self.html = html
    self.policy = policy
    scripts = directives["sandbox"]?.contains("allow-scripts") == true && directives["script-src"]?.contains("'unsafe-inline'") == true
  }

  public static func file(_ html: Data) -> SealedDocument? {
    SealedDocument(html: html, policy: "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox")
  }

  public static let address = URL(string: "https://sealed.invalid/")!

  public var response: HTTPURLResponse? {
    HTTPURLResponse(url: Self.address, statusCode: 200, httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": policy, "Referrer-Policy": "no-referrer", "X-DNS-Prefetch-Control": "off"])
  }

  static func reachesNothing(_ directives: [String: [String]]) -> Bool {
    let local: Set<String> = ["'none'", "'unsafe-inline'", "data:", "blob:"]
    let hashes = ["'nonce-", "'sha256-", "'sha384-", "'sha512-"]
    return directives.allSatisfy { name, sources in
      !name.hasSuffix("-src") || sources.allSatisfy { source in
        let lowered = source.lowercased()
        return local.contains(lowered) || hashes.contains { lowered.hasPrefix($0) }
      }
    }
  }

  static func directives(_ policy: String) -> [String: [String]]? {
    var found: [String: [String]] = [:]
    for part in policy.split(separator: ";") {
      let words = part.split(whereSeparator: \.isWhitespace).map(String.init)
      guard let name = words.first?.lowercased() else { continue }
      if found[name] == nil { found[name] = Array(words.dropFirst()) }
    }
    return found.isEmpty ? nil : found
  }
}

public enum PageOpening: Equatable, Sendable {
  case shell(URL)
  case content(URL, title: String, scripts: Bool)
}

public struct SealedRules: Equatable, Sendable {
  public enum Kind: Equatable, Sendable { case document, shell(URL), content(URL) }
  public enum Verdict: Equatable, Sendable { case allow, deny, reopen, outside(URL) }
  public struct Request: Equatable, Sendable {
    public let url: URL
    public let mainFrame: Bool
    public let link: Bool
    public init(url: URL, mainFrame: Bool, link: Bool) { self.url = url; self.mainFrame = mainFrame; self.link = link }
  }

  public let kind: Kind
  public let app: URL

  public init(kind: Kind, app: URL) { self.kind = kind; self.app = app }

  public func decide(_ request: Request) -> Verdict {
    let url = request.url
    switch kind {
    case .document:
      if request.mainFrame, url == SealedDocument.address, !request.link { return .allow }
    case .content(let start):
      if request.mainFrame, url == start, !request.link { return .allow }
      if request.mainFrame, url.fragment != nil, Self.same(url, start) { return .allow }
    case .shell(let start):
      if request.mainFrame {
        if Self.origin(url) == Self.origin(start) { return url.path.hasPrefix("/_c/") ? .deny : .allow }
        if Self.origin(url) == Self.origin(app), url.path == "/api/pages/open" { return .reopen }
      } else {
        return Self.origin(url) == Self.origin(start) && url.path.hasPrefix("/_c/") ? .allow : .deny
      }
    }
    return request.link && request.mainFrame ? outside(url) : .deny
  }

  public func newWindow(_ url: URL, fromMainFrame: Bool) -> Verdict {
    guard fromMainFrame else { return .deny }
    if case .shell = kind, Self.origin(url) == Self.origin(app), url.path == "/api/pages/open" { return .reopen }
    return outside(url)
  }

  public func accepts(policy: String?) -> Bool {
    guard case .content = kind else { return true }
    guard let directives = policy.flatMap(SealedDocument.directives) else { return false }
    return directives["sandbox"]?.contains("allow-same-origin") == false && directives["connect-src"] == ["'none'"]
  }

  private func outside(_ url: URL) -> Verdict {
    ["https", "http"].contains(url.scheme?.lowercased() ?? "") && url.host()?.isEmpty == false && url != SealedDocument.address ? .outside(url) : .deny
  }

  static func origin(_ url: URL) -> String {
    let scheme = url.scheme?.lowercased() ?? ""
    return "\(scheme)://\(url.host()?.lowercased() ?? ""):\(url.port ?? (scheme == "https" ? 443 : 80))"
  }

  private static func same(_ a: URL, _ b: URL) -> Bool { origin(a) == origin(b) && a.path == b.path && a.query == b.query }
}
