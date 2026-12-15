import CryptoKit
import Foundation

public struct PasskeyHandoff: Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  public enum Answer: Equatable, Sendable { case code(String), cancelled, foreign }

  public static let expired = "This sign-in link has expired. Try again from the app."

  let verifier: String
  public let challenge: String
  public let state: String

  public init() {
    self.init(verifier: Self.random(32), state: Self.random(16))
  }

  init(verifier: String, state: String) {
    self.verifier = verifier
    self.state = state
    challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
  }

  public func link(_ address: BotroomAddress, addPasskeyFor accountId: String? = nil) -> URL {
    var parts = URLComponents(url: address.url("/app-sign-in"), resolvingAgainstBaseURL: false)!
    parts.queryItems = [URLQueryItem(name: "challenge", value: challenge), URLQueryItem(name: "state", value: state)]
    if let accountId { parts.queryItems?.append(URLQueryItem(name: "addPasskeyFor", value: accountId)) }
    return parts.url!
  }

  public func registrationAdded(_ url: URL) -> Bool {
    guard url.scheme == "botroom", url.host == "passkey-registration",
          let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return false }
    return items.filter { $0.name == "state" }.map(\.value) == [state]
      && items.filter { $0.name == "added" }.map(\.value) == ["true"]
  }

  public func answer(_ url: URL) -> Answer {
    guard url.scheme == "botroom", url.host == "signed-in",
          let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
          items.filter({ $0.name == "state" }).map(\.value) == [state] else { return .foreign }
    let codes = items.filter { $0.name == "code" }.compactMap(\.value)
    if codes.isEmpty { return .cancelled }
    guard codes.count == 1, let code = codes.first, !code.isEmpty, code.count <= 256 else { return .foreign }
    return .code(code)
  }

  public var description: String { "PasskeyHandoff" }
  public var debugDescription: String { description }
  public var customMirror: Mirror { Mirror(self, children: [:]) }

  static func random(_ count: Int) -> String {
    var generator = SystemRandomNumberGenerator()
    return base64URL(Data((0..<count).map { _ in UInt8.random(in: .min ... .max, using: &generator) }))
  }

  static func base64URL(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
}
