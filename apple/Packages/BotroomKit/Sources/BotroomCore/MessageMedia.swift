import Foundation

public struct MessageImageSource: Hashable, Sendable {
  public let original: URL?
  public let proxyPath: String?

  public init(raw: String, signatures: [String: String]?) {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.utf8.count <= 2048, var parts = URLComponents(string: trimmed),
          let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil,
          ["https", "http"].contains(parts.scheme?.lowercased() ?? ""), let original = parts.url else {
      self.original = nil; proxyPath = nil; return
    }
    self.original = original
    guard parts.scheme?.lowercased() == "https" else { proxyPath = nil; return }
    parts.scheme = "https"
    parts.host = host.lowercased()
    parts.fragment = nil
    if parts.port == 443 { parts.port = nil }
    if parts.path.isEmpty { parts.path = "/" }
    guard let normalized = parts.url?.absoluteString, let signature = signatures?[normalized], !signature.isEmpty else {
      proxyPath = nil; return
    }
    var proxy = URLComponents()
    proxy.path = "/api/v1/media/image"
    proxy.queryItems = [URLQueryItem(name: "u", value: normalized), URLQueryItem(name: "s", value: signature)]
    proxy.percentEncodedQuery = proxy.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    proxyPath = proxy.string
  }
}

public enum MessageMediaFailure: Error, Equatable, Sendable { case unavailable, signedOut }

public struct MessageMediaClient: Sendable {
  private let http: any HTTPClient
  public init(http: any HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func image(_ source: MessageImageSource, address: BotroomAddress, cookie: String) async throws(MessageMediaFailure) -> Data {
    guard let path = source.proxyPath else { throw .unavailable }
    var request = URLRequest(url: address.url(path))
    request.setValue("image/png, image/jpeg, image/webp, image/gif, image/avif", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    let response: HTTPResult
    do { response = try await http.send(request) } catch { throw .unavailable }
    if response.status == 401 { throw .signedOut }
    let type = response.headers.first { $0.key.lowercased() == "content-type" }?.value.split(separator: ";").first?.lowercased()
    guard response.status == 200, let type, ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"].contains(type),
          !response.body.isEmpty, response.body.count <= 10 * 1024 * 1024 else { throw .unavailable }
    return response.body
  }
}
