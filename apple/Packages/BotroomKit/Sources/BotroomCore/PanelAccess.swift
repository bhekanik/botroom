import Foundation

struct PanelAccess: Sendable {
  let address: BotroomAddress
  let cookie: String
  let http: any HTTPClient

  func read<Value: Sendable>(_ path: String, unreadable: String, decode: @escaping @Sendable (Data) -> Value?) async -> PreferenceReply<Value> {
    await PreferenceRequest(path: path).reply(http, address: address, cookie: cookie, unreadable: unreadable, decode: decode)
  }

  func change<Value: Sendable>(_ request: PreferenceRequest, unreadable: String, decode: @escaping @Sendable (Data) -> Value?) async -> ChangeReply<Value> {
    await request.changeReply(http, address: address, cookie: cookie, unreadable: unreadable, decode: decode)
  }

  func image(_ path: String) async -> PanelImage {
    var request = URLRequest(url: address.url(path))
    request.setValue("image/jpeg, image/png", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    guard let result = try? await http.send(request) else { return .failed }
    if result.status == 404 { return .none }
    let kind = result.headers.first { $0.key.caseInsensitiveCompare("Content-Type") == .orderedSame }?.value.lowercased() ?? ""
    if result.status == 200, kind.hasPrefix("image/jpeg") || kind.hasPrefix("image/png") { return .image(result.body) }
    if case .botroomError(let status, let code, _) = ServerReply.v1(status: result.status, body: result.body), status == 401 || code == "auth_required" { return .signedOut }
    return result.status == 401 ? .signedOut : .failed
  }

  static func workspace(_ chat: String?) -> String {
    "/api/v1/workspace?transcript=none" + (chat.map { "&chat=\(CommandClient.part($0))" } ?? "")
  }

  nonisolated static func data(_ body: Data) -> [String: Any]? {
    ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["data"] as? [String: Any]
  }

  nonisolated static func accepted(_ body: Data) -> Bool? { true }
}

enum PanelImage: Sendable { case image(Data), none, signedOut, failed }

enum PanelOwner {
  static func mine(_ data: [String: Any], botId: String) -> Bool {
    let bot = JSON.objects(data["bots"]).first { $0["id"] as? String == botId }
    if let access = bot?["access"] as? [String: Any] { return access["mine"] as? Bool ?? false }
    return (data["viewer"] as? [String: Any])?["owner"] as? Bool != false
  }
}

extension PreferenceReadback {
  func ready() async -> Bool {
    if !fresh, !busy { await refresh() }
    await settle()
    return canChange
  }
}
