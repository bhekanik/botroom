import Foundation

public struct AccountPasskey: Decodable, Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String?
  public let origin: String?

  public var label: String { name.flatMap { $0.isEmpty ? nil : $0 } ?? "Passkey" }
  public var host: String? { origin.flatMap { URL(string: $0)?.host } }
}

public enum AccountPasskeyError: Error, LocalizedError, Equatable, Sendable {
  case signedOut
  case unavailable
  case refused(String)

  public var errorDescription: String? {
    switch self {
    case .signedOut: "Sign in again to manage your passkeys."
    case .unavailable: "Couldn’t reach your passkeys. Try again."
    case .refused(let message): message
    }
  }
}

extension AuthClient {
  public func passkeys(_ address: BotroomAddress, cookie: String) async throws(AccountPasskeyError) -> [AccountPasskey] {
    let data = try await sendPasskeyRequest("/api/auth/passkey/list-user-passkeys", address: address, cookie: cookie)
    guard let keys = try? JSONDecoder().decode([AccountPasskey].self, from: data) else { throw .unavailable }
    return keys
  }

  public func removePasskey(_ id: String, address: BotroomAddress, cookie: String) async throws(AccountPasskeyError) {
    let body = try? JSONEncoder().encode(["id": id])
    guard let body else { throw .unavailable }
    _ = try await sendPasskeyRequest("/api/auth/passkey/delete-passkey", address: address, cookie: cookie, body: body)
  }

  private func sendPasskeyRequest(_ path: String, address: BotroomAddress, cookie: String, body: Data? = nil) async throws(AccountPasskeyError) -> Data {
    var request = URLRequest(url: address.url(path))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
      request.httpBody = body
    }
    guard let result = try? await http.send(request) else { throw .unavailable }
    if result.status == 401 { throw .signedOut }
    switch ServerReply.auth(status: result.status, body: result.body) {
    case .ok(let data): return data
    case .authError(_, _, let message), .botroomError(_, _, let message): throw .refused(message)
    case .notBotroom: throw .unavailable
    }
  }
}
