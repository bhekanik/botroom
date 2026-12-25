import BotroomContract
import Foundation

public struct ConversationModelOverride: Equatable, Sendable {
  public let provider: String
  public let model: String
  public let name: String
  public init(provider: String, model: String, name: String) {
    self.provider = provider; self.model = model; self.name = name
  }
}

public struct StopNotice: Equatable, Sendable, Decodable {
  public let id: String
  public let text: String
  public init(id: String, text: String) { self.id = id; self.text = text }
}

public struct ConversationContext: Equatable, Sendable {
  public let chatId: String?
  public let starters: [ConversationStarter]
  public let modelOverride: ConversationModelOverride?
  public let access: ConversationAccess
  public let models: ModelsSnapshot?
  public let stopNotice: StopNotice?
  public var doctor: ChatDoctor? = nil
  public var retry: RunRetry? = nil
}

enum ConversationContextRead: Sendable {
  case context(ConversationContext), signedOut, unavailable
}

struct ConversationContextClient: Sendable {
  let http: any HTTPClient

  func read(address: BotroomAddress, cookie: String, botId: String, chatId: String?) async -> ConversationContextRead {
    var parts = URLComponents(url: address.url("/api/v1/workspace"), resolvingAgainstBaseURL: false)!
    parts.queryItems = [URLQueryItem(name: "transcript", value: "none")]
    if let chatId { parts.queryItems?.append(URLQueryItem(name: "chat", value: chatId)) }
    parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    guard let url = parts.url else { return .unavailable }
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    let response: HTTPResult
    do { response = try await http.send(request) } catch { return .unavailable }
    switch ServerReply.v1(status: response.status, body: response.body) {
    case .ok(let body):
      let decoder = JSONDecoder()
      guard let envelope = try? decoder.decode(Components.Schemas.WorkspaceEnvelope.self, from: body),
            envelope.data.bots.contains(where: { $0.id == botId }),
            chatId == nil || envelope.data.chats.contains(where: { $0.id == chatId && $0.botId == botId }),
            let projection = try? decoder.decode(Projection.self, from: body),
            let bot = projection.data.bots.first(where: { $0.id == botId }) else { return .unavailable }
      let chat = chatId.flatMap { selected in projection.data.chats.first { $0.id == selected && $0.botId == botId } }
      let access = ConversationAccess(canWrite: chat != nil && chat?.access?.canSend != false && chat?.access?.mine != false,
                                      ownsBot: bot.access?.mine != false)
      let starters = ConversationStarter.choices(instructions: bot.instructions, work: chatId == nil ? [] : projection.data.work)
      let ref = chat?.conversationModel?.override
      let model: ConversationModelOverride? = ref.flatMap { ref in
        guard !ref.provider.isEmpty, !ref.model.isEmpty else { return nil }
        let named = projection.data.models.first { $0.provider == ref.provider && $0.id == ref.model }?.name?
          .trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = ref.model.hasPrefix("gpt-") ? "GPT-" + String(ref.model.dropFirst(4)) : ref.model
        let label = named.flatMap { $0.isEmpty ? nil : $0 } ?? fallback
        return ConversationModelOverride(provider: ref.provider, model: ref.model, name: label)
      }
      return .context(ConversationContext(chatId: chatId, starters: starters, modelOverride: model, access: access,
                                          models: ModelsSnapshot.decode(body), stopNotice: chatId == nil ? nil : projection.data.stopNotice,
                                          doctor: chat?.doctor, retry: chat?.retry))
    case .botroomError(let status, let code, _):
      return status == 401 || code == "auth_required" ? .signedOut : .unavailable
    case .authError, .notBotroom: return .unavailable
    }
  }

  private struct Projection: Decodable {
    struct Body: Decodable {
      struct Access: Decodable { let mine: Bool?; let canSend: Bool? }
      struct Bot: Decodable {
        let id: String
        let instructions: String?
        let access: Access?
        enum CodingKeys: CodingKey { case id, instructions, access }
        init(from decoder: Decoder) throws {
          let fields = try decoder.container(keyedBy: CodingKeys.self)
          id = try fields.decode(String.self, forKey: .id)
          instructions = try? fields.decodeIfPresent(String.self, forKey: .instructions)
          access = try? fields.decodeIfPresent(Access.self, forKey: .access)
        }
      }
      struct Work: Decodable {
        let id: String?
        let title: String?
        let status: String?
        let priority: Int
        enum CodingKeys: CodingKey { case id, title, status, priority }
        init(from decoder: Decoder) throws {
          let fields = try? decoder.container(keyedBy: CodingKeys.self)
          id = try? fields?.decodeIfPresent(String.self, forKey: .id)
          title = try? fields?.decodeIfPresent(String.self, forKey: .title)
          status = try? fields?.decodeIfPresent(String.self, forKey: .status)
          priority = (try? fields?.decodeIfPresent(Int.self, forKey: .priority)) ?? 0
        }
      }
      struct Chat: Decodable {
        struct ModelRef: Decodable { let provider: String; let model: String }
        struct ConversationModel: Decodable { let override: ModelRef? }
        let id: String
        let botId: String
        let conversationModel: ConversationModel?
        let access: Access?
        let doctor: ChatDoctor?
        let retry: RunRetry?
        enum CodingKeys: CodingKey { case id, botId, conversationModel, access, doctor, retry }
        init(from decoder: Decoder) throws {
          let fields = try decoder.container(keyedBy: CodingKeys.self)
          id = try fields.decode(String.self, forKey: .id)
          botId = try fields.decode(String.self, forKey: .botId)
          conversationModel = try? fields.decodeIfPresent(ConversationModel.self, forKey: .conversationModel)
          access = try? fields.decodeIfPresent(Access.self, forKey: .access)
          doctor = try? fields.decodeIfPresent(ChatDoctor.self, forKey: .doctor)
          retry = try? fields.decodeIfPresent(RunRetry.self, forKey: .retry)
        }
      }
      struct Model: Decodable {
        let provider: String
        let id: String
        let name: String?
      }
      let bots: [Bot]
      let chats: [Chat]
      let models: [Model]
      let work: [ConversationStarter.Work]
      let stopNotice: StopNotice?
      enum CodingKeys: CodingKey { case bots, chats, models, work, stopNotice }
      init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        bots = try fields.decode([Bot].self, forKey: .bots)
        chats = try fields.decode([Chat].self, forKey: .chats)
        models = (try? fields.decodeIfPresent([Model].self, forKey: .models)) ?? []
        stopNotice = try? fields.decodeIfPresent(StopNotice.self, forKey: .stopNotice)
        let rows = (try? fields.decodeIfPresent([Work].self, forKey: .work)) ?? []
        work = rows.compactMap { row in
          guard let id = row.id, !id.isEmpty, let title = row.title, let status = row.status else { return nil }
          return ConversationStarter.Work(id: id, title: title, status: status, priority: row.priority)
        }
      }
    }
    let data: Body
  }
}
