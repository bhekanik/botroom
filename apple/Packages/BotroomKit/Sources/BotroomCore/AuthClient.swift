import BotroomContract
import Foundation

public struct AuthClient: Sendable {
  public enum SetupMode: String, Equatable, Sendable {
    case local
    case tailscale
    case token
    case disabled
  }

  public struct AccessInfo: Equatable, Sendable {
    public let setupRequired: Bool
    public let setup: Bool
    public let setupMode: SetupMode?
    public let setupEmail: String?

    public init(setupRequired: Bool, setup: Bool, setupMode: SetupMode? = nil, setupEmail: String?) {
      self.setupRequired = setupRequired
      self.setup = setup
      self.setupMode = setupMode
      self.setupEmail = setupEmail
    }
  }

  public enum ProbeResult: Equatable, Sendable { case botroom, notBotroom, offline, tlsFailure, unreachable }

  public enum SignInResult: Equatable, Sendable {
    case signedIn(Account, cookie: String)
    case refused(message: String)
    case rateLimited
    case notBotroom, offline, tlsFailure, unreachable
  }

  public enum SessionCheck: Equatable, Sendable {
    case valid(minimumBuild: String?)
    case signedOut
    case notBotroom, offline, unreachable
  }

  let http: HTTPClient

  public init(http: HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func probe(_ address: BotroomAddress) async -> ProbeResult {
    var request = URLRequest(url: address.url("/api/v1/capabilities"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    do {
      let result = try await http.send(request)
      switch ServerReply.v1(status: result.status, body: result.body) {
      case .ok, .botroomError: return .botroom
      case .notBotroom, .authError: return .notBotroom
      }
    } catch .offline { return .offline } catch .tlsFailure { return .tlsFailure } catch { return .unreachable }
  }

  public func access(_ address: BotroomAddress, setupToken: String? = nil) async -> AccessInfo? {
    var request = URLRequest(url: address.url("/api/access"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let setupToken, !setupToken.isEmpty {
      request.setValue(setupToken, forHTTPHeaderField: "x-botroom-setup-token")
    }
    guard let result = try? await http.send(request), (200..<300).contains(result.status) else { return nil }
    struct Reply: Decodable { let setupRequired: Bool; let setup: Bool; let setupMode: String?; let setupEmail: String? }
    guard let reply = try? JSONDecoder().decode(Reply.self, from: result.body) else { return nil }
    return AccessInfo(
      setupRequired: reply.setupRequired,
      setup: reply.setup,
      setupMode: reply.setupMode.flatMap(SetupMode.init(rawValue:)),
      setupEmail: reply.setupEmail
    )
  }

  public func register(_ address: BotroomAddress, name: String, email: String?, password: String, setupToken: String? = nil) async -> SignInResult {
    var request = URLRequest(url: address.url("/api/access/register"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    if let setupToken, !setupToken.isEmpty {
      request.setValue(setupToken, forHTTPHeaderField: "x-botroom-setup-token")
    }
    var payload: [String: String] = ["name": name, "password": password]
    if let email, !email.isEmpty { payload["email"] = email }
    request.httpBody = try? JSONEncoder().encode(payload)
    return await signedIn(request, address: address)
  }

  public func signIn(_ address: BotroomAddress, email: String, password: String) async -> SignInResult {
    var request = URLRequest(url: address.url("/api/auth/sign-in/email"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.httpBody = try? JSONEncoder().encode(["email": email, "password": password])
    return await signedIn(request, address: address)
  }

  public func exchange(_ address: BotroomAddress, code: String, handoff: PasskeyHandoff) async -> SignInResult {
    var request = URLRequest(url: address.url("/api/auth/app-exchange"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.httpBody = try? JSONEncoder().encode(["code": code, "verifier": handoff.verifier])
    return await signedIn(request, address: address)
  }

  private func signedIn(_ request: URLRequest, address: BotroomAddress) async -> SignInResult {
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .offline } catch .tlsFailure { return .tlsFailure } catch { return .unreachable }
    switch ServerReply.auth(status: result.status, body: result.body) {
    case .ok(let body):
      struct Reply: Decodable { struct User: Decodable { let id: String; let name: String?; let email: String }; let user: User }
      guard let reply = try? JSONDecoder().decode(Reply.self, from: body),
            let cookie = Self.sessionCookie(in: result.headers, address: address) else { return .notBotroom }
      let name = reply.user.name?.trimmingCharacters(in: .whitespaces).isEmpty == false ? reply.user.name! : reply.user.email
      return .signedIn(Account(id: reply.user.id, name: name, email: reply.user.email), cookie: cookie)
    case .authError(let status, _, let message), .botroomError(let status, _, let message):
      return status == 429 ? .rateLimited : .refused(message: message)
    case .notBotroom:
      return .notBotroom
    }
  }

  public func check(_ address: BotroomAddress, cookie: String) async -> SessionCheck {
    var request = URLRequest(url: address.url("/api/v1/capabilities"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .offline } catch { return .unreachable }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let body):
      let reply = try? JSONDecoder().decode(Components.Schemas.CapabilitiesEnvelope.self, from: body)
      return .valid(minimumBuild: reply?.data.clients.map { String($0.apple.minimumBuild) })
    case .botroomError(let status, let code, _):
      return status == 401 || code == "auth_required" ? .signedOut : .valid(minimumBuild: nil)
    case .notBotroom, .authError:
      return .notBotroom
    }
  }

  public func signOut(_ address: BotroomAddress, cookie: String) async {
    var request = URLRequest(url: address.url("/api/auth/sign-out"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.httpBody = Data("{}".utf8)
    _ = try? await http.send(request)
  }

  static func sessionCookie(in headers: [String: String], address: BotroomAddress) -> String? {
    var fields: [String: String] = [:]
    for (key, value) in headers where key.lowercased() == "set-cookie" { fields["Set-Cookie"] = value }
    let cookies = HTTPCookie.cookies(withResponseHeaderFields: fields, for: address.origin)
    return cookies.first(where: { $0.name == address.sessionCookieName })?.value
  }
}
