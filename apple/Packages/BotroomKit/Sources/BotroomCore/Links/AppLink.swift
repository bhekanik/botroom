import Foundation

public enum AppLink: Equatable, Sendable {
  case conversation(botId: String, chatId: String?, anchor: ConversationAnchor?, panel: String?)
  case group(id: String, entry: String?)

  public init?(_ url: URL, at address: BotroomAddress) {
    guard SealedRules.origin(url) == SealedRules.origin(address.origin), url.user() == nil, url.password() == nil,
          let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
    let path = parts.percentEncodedPath.split(separator: "/").map { $0.removingPercentEncoding ?? String($0) }
    func value(_ name: String) -> String? { parts.queryItems?.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 } }
    if path.count == 2, path[0] == "g", path[1] != "new" {
      self = .group(id: path[1], entry: value("card"))
    } else if path.count == 2 || path.count == 4 && path[2] == "c", path[0] == "b" {
      let anchor = value("card").flatMap(ConversationAnchor.init(card:)) ?? value("at").flatMap(ConversationAnchor.init(search:))
      self = .conversation(botId: path[1], chatId: path.count == 4 ? path[3] : nil, anchor: anchor, panel: value("panel"))
    } else {
      return nil
    }
  }

  public func opensHere(bots: Set<String>, chatIds: [String: String], groups: Set<String>) -> Bool {
    switch self {
    case .group(let id, _): groups.contains(id)
    case .conversation(let botId, let chatId, _, _): bots.contains(botId) && (chatId == nil || chatIds[botId] == chatId)
    }
  }
}
