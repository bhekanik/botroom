import Foundation

public struct BotCopy: Equatable, Sendable {
  public let name: String
  public let markdown: Data
}

public enum BotCopyResult: Equatable, Sendable { case copy(BotCopy), signedOut, failed(String) }

struct BotCopyClient: Sendable {
  let http: any HTTPClient

  func read(_ address: BotroomAddress, cookie: String, botId: String) async -> BotCopyResult {
    var request = URLRequest(url: address.url("\(BotPaths.bot(botId))/export"))
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.timeoutInterval = 60
    guard let result = try? await http.send(request) else { return .failed(PreferenceRequest.unreachable) }
    let disposition = result.headers.first { $0.key.caseInsensitiveCompare("Content-Disposition") == .orderedSame }?.value
    if result.status == 200, let disposition { return .copy(BotCopy(name: Self.name(disposition) ?? "bot.md", markdown: result.body)) }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .botroomError(let status, let code, let message): return status == 401 || code == "auth_required" ? .signedOut : .failed(message)
    case .ok, .authError, .notBotroom: return .failed(BotProfileStore.unreadable)
    }
  }

  static func name(_ disposition: String) -> String? {
    guard let encoded = disposition.firstMatch(of: /filename\*=UTF-8''([^;]+)/)?.1.removingPercentEncoding else { return nil }
    let name = encoded.split(separator: "/").last.map(String.init) ?? ""
    return name.isEmpty || name.hasPrefix(".") ? nil : name
  }
}
