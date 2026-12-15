import Foundation

public struct WorkspaceNames: Equatable, Sendable {
  public struct Chat: Equatable, Sendable {
    public let botId: String
  }

  public let bots: [String: String]
  public let chats: [String: Chat]
  public let models: [String: String]

  public init(bots: [String: String], chats: [String: Chat], models: [String: String]) {
    self.bots = bots; self.chats = chats; self.models = models
  }

  static func reply(_ http: any HTTPClient, address: BotroomAddress, cookie: String, unreadable: String) async -> PreferenceReply<WorkspaceNames> {
    await PreferenceRequest(path: "/api/v1/workspace?transcript=none")
      .reply(http, address: address, cookie: cookie, unreadable: unreadable, decode: decode)
  }

  static func decode(_ body: Data) -> WorkspaceNames? {
    guard let data = try? JSONDecoder().decode(Envelope.self, from: body).data else { return nil }
    let bots = data.bots.compactMap(\.row).map { ($0.id, $0.name) }
    let chats = (data.chats ?? []).compactMap(\.row).map { chat in
      (chat.id, Chat(botId: chat.botId))
    }
    let models = (data.models ?? []).compactMap(\.row).map { ($0.id, $0.name) }
    return WorkspaceNames(bots: Dictionary(bots) { first, _ in first }, chats: Dictionary(chats) { first, _ in first },
                          models: Dictionary(models) { first, _ in first })
  }

  private struct Attempt<Row: Decodable>: Decodable {
    let row: Row?
    init(from decoder: Decoder) throws { row = try? Row(from: decoder) }
  }
  private struct Named: Decodable { let id: String; let name: String }
  private struct ChatRow: Decodable { let id: String; let botId: String }
  private struct Body: Decodable {
    let bots: [Attempt<Named>]
    let chats: [Attempt<ChatRow>]?
    let models: [Attempt<Named>]?
  }
  private struct Envelope: Decodable { let data: Body }
}
