import Foundation

public struct SearchPerson: Identifiable, Equatable, Sendable, Decodable {
  public let key: String
  public let name: String?
  public let you: Bool
  public var id: String { key }
  public var label: String { you ? "You" : name ?? "Someone" }
}

public struct SearchArtifact: Identifiable, Equatable, Sendable, Decodable {
  public let id: String
  public let name: String
}

enum SearchRead<Value: Sendable>: Sendable {
  case value(Value)
  case signedOut, offline, unreachable, rebuilding, failed
}

struct SearchClient: Sendable {
  static let limit = 20
  let http: any HTTPClient
  let address: BotroomAddress
  let cookie: String

  func results(_ query: String, filters: SearchFilters, now: Date) async -> SearchRead<[SearchResult]> {
    var parts = URLComponents()
    parts.path = "/api/v1/search"
    parts.queryItems = [URLQueryItem(name: "q", value: query)] + filters.queryItems(now: now)
      + [URLQueryItem(name: "limit", value: String(Self.limit))]
    parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    guard let path = parts.string else { return .failed }
    return await read(path, decode: SearchResult.decode)
  }

  func directory() async -> SearchRead<SearchDirectory> {
    await read("/api/v1/workspace?transcript=none", decode: SearchDirectory.decode)
  }

  func artifacts(bot: String) async -> SearchRead<[SearchArtifact]> {
    let id = bot.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? bot
    return await read("/api/v1/bots/\(id)/library") { body in
      struct Envelope: Decodable {
        struct Body: Decodable { let artifacts: [SearchArtifact] }
        let data: Body
      }
      return try? JSONDecoder().decode(Envelope.self, from: body).data.artifacts
    }
  }

  func record(_ event: SearchEvent) async {
    guard let body = try? JSONEncoder().encode(event) else { return }
    var request = self.request("/api/v1/search/events")
    request.httpMethod = "POST"
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    _ = try? await http.send(request)
  }

  private func read<Value: Sendable>(_ path: String, decode: (Data) -> Value?) async -> SearchRead<Value> {
    let reply: HTTPResult
    do { reply = try await http.send(request(path)) }
    catch .offline { return .offline }
    catch { return .unreachable }
    switch ServerReply.v1(status: reply.status, body: reply.body) {
    case .ok(let body): return decode(body).map { .value($0) } ?? .failed
    case .botroomError(let status, let code, _):
      if status == 401 || code == "auth_required" { return .signedOut }
      return status == 503 ? .rebuilding : .failed
    case .notBotroom, .authError: return .failed
    }
  }

  private func request(_ path: String) -> URLRequest {
    var request = URLRequest(url: address.url(path))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    return request
  }
}

struct SearchEvent: Encodable, Equatable, Sendable {
  enum Name: String, Encodable { case opened, resultOpened = "result_opened" }
  let session: String
  let event: Name
  let kind: String?
}
