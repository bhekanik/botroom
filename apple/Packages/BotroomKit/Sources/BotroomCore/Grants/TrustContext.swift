import Foundation

public struct TrustBot: Equatable, Sendable {
  public let id: String
  public let name: String
  public let mine: Bool
}

struct TrustContext {
  let workers: [String: String]
  let jobs: [String: [String: Any]]
  let owner: Bool
  private let bots: [String: TrustBot]
  private let chats: [String: String]

  init(_ data: [String: Any]) {
    func byId<Value>(_ key: String, _ value: ([String: Any]) -> Value?) -> [String: Value] {
      Dictionary(JSON.objects(data[key]).compactMap { row in JSON.string(row["id"]).flatMap { id in value(row).map { (id, $0) } } }, uniquingKeysWith: { first, _ in first })
    }
    let viewer = (data["viewer"] as? [String: Any])?["owner"] as? Bool
    owner = viewer != false
    workers = byId("workers") { JSON.string($0["name"]) ?? "your computer" }
    jobs = byId("jobs") { $0 }
    chats = byId("chats") { JSON.string($0["botId"]) }
    bots = byId("bots") { row in
      guard let id = JSON.string(row["id"]), let name = JSON.string(row["name"]) else { return nil }
      let access = row["access"] as? [String: Any]
      return TrustBot(id: id, name: name, mine: access.map { $0["mine"] as? Bool ?? false } ?? (viewer != false))
    }
  }

  func bot(_ value: Any?, chatId: Any?) -> TrustBot? {
    guard let id = JSON.string(value), let bot = bots[id] else { return nil }
    guard let chat = JSON.string(chatId), let owner = chats[chat] else { return bot }
    return owner == id ? bot : nil
  }

  func bot(ofChat chatId: Any?) -> TrustBot? { JSON.string(chatId).flatMap { chats[$0] }.flatMap { bots[$0] } }

  func bot(ofJob value: Any?, chatId: Any?) -> TrustBot? { JSON.string(value).flatMap { jobs[$0] }.flatMap { bot($0["botId"], chatId: chatId) } }
}
