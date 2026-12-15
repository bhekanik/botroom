import BotroomContract
import Foundation

public enum ModelsTarget: Hashable, Sendable {
  case newBot, background(BackgroundJob), fallback, sameModel, chat(String), picker
}

public enum ModelsChange: Equatable, Sendable {
  case newBot(ModelRef?)
  case background(BackgroundJob, ModelRef?)
  case fallback([ModelRef], words: String)
  case sameModel(Bool)
  case chat(id: String, botId: String, ModelRef?)
  case picker(show: Set<String>, hide: Set<String>)

  public var target: ModelsTarget {
    switch self {
    case .newBot: .newBot
    case .background(let job, _): .background(job)
    case .fallback: .fallback
    case .sameModel: .sameModel
    case .chat(let id, _, _): .chat(id)
    case .picker: .picker
    }
  }

  var words: String {
    switch self {
    case .newBot: "New bots model changed"
    case .background(let job, _): "\(job.title) model changed"
    case .fallback(_, let words): words
    case .sameModel(let on): on ? "Same model tried through your other providers first" : "Failed models go straight to your list"
    case .chat: "Model changed for this chat"
    case .picker: "Models in pickers changed"
    }
  }

  public func matches(_ value: ModelsSnapshot) -> Bool {
    switch self {
    case .newBot(let ref): value.newBot.map { $0.chosen == ref } ?? false
    case .background(let job, let ref):
      value.background[job].map { $0.chosen == ref } ?? false
    case .fallback(let refs, _): value.fallback?.models.map(\.id) == refs
    case .sameModel(let on): value.fallback?.sameModel?.enabled == on
    case .chat(let id, _, let ref): (value.chats[id]?.override ?? nil) == ref
    case .picker(let show, let hide): value.picker?.show == show && value.picker?.hide == hide
    }
  }

  func request(in value: ModelsSnapshot) -> PreferenceRequest? {
    guard let revision = value.revision(of: target) else { return nil }
    switch self {
    case .newBot(let ref):
      return .json("/api/v1/model-settings/new_bot", ModelChoice(value: ref, expectedRevision: revision))
    case .background(let job, let ref):
      return .json("/api/v1/background-models/\(job.rawValue)", ModelChoice(value: ref, expectedRevision: revision))
    case .fallback(let refs, _):
      return .json("/api/v1/model-fallback", FallbackChoice(models: refs, expectedRevision: revision))
    case .sameModel(let on):
      return .json("/api/v1/model-fallback/same-model", Components.Schemas.ModelFallbackSameModel(expectedRevision: revision, sameModel: on))
    case .chat(let id, let botId, let ref):
      return .json("/api/v1/preferences/change", ChatChoice(botId: botId, chatId: id, value: ref, expectedRevision: revision))
    case .picker(let show, let hide):
      return .json("/api/v1/model-settings/picker", PickerChoice(value: .init(show: show.sorted(), hide: hide.sorted()), expectedRevision: revision))
    }
  }

  func undo(_ receipt: ModelsReceipt, from value: ModelsSnapshot) -> ModelsUndo? {
    guard let before = Self.current(target, in: value, botId: botId) else { return nil }
    let id: Int? = switch self {
    case .newBot, .background, .picker: receipt.revision
    case .fallback, .chat: receipt.auditId
    case .sameModel: receipt.sameModel?.revision
    }
    return id.map { ModelsUndo(change: self, before: before, id: $0) }
  }

  private var botId: String? { if case .chat(_, let botId, _) = self { botId } else { nil } }

  private static func current(_ target: ModelsTarget, in value: ModelsSnapshot, botId: String?) -> ModelsChange? {
    switch target {
    case .newBot: value.newBot.map { .newBot($0.chosen) }
    case .background(let job): value.background[job].map { .background(job, $0.chosen) }
    case .fallback: value.fallback.map { .fallback($0.models.map(\.id), words: "") }
    case .sameModel: value.fallback?.sameModel.map { .sameModel($0.enabled) }
    case .chat(let id): botId.map { .chat(id: id, botId: $0, value.chats[id]?.override) }
    case .picker: value.picker.map { .picker(show: $0.show, hide: $0.hide) }
    }
  }
}

public struct ModelsUndo: Equatable, Sendable {
  let change: ModelsChange
  let before: ModelsChange
  let id: Int
  public var target: ModelsTarget { change.target }
  public var words: String { change.words }

  var request: PreferenceRequest? {
    let body = UndoBody(id: id, expectedRevision: id)
    switch change {
    case .newBot: return .json("/api/v1/model-settings/new_bot/undo", body)
    case .picker: return .json("/api/v1/model-settings/picker/undo", body)
    case .background(let job, _): return .json("/api/v1/background-models/\(job.rawValue)/undo", body)
    case .fallback: return .json("/api/v1/model-fallback/undo", body)
    case .sameModel(let on):
      return .json("/api/v1/model-fallback/same-model", Components.Schemas.ModelFallbackSameModel(expectedRevision: id, sameModel: !on))
    case .chat(let chatId, let botId, _):
      return .json("/api/v1/preferences/undo", UndoBody(botId: botId, chatId: chatId, id: id, expectedRevision: id))
    }
  }
}

struct ModelsReceipt: Decodable, Sendable {
  struct Same: Decodable, Sendable { let revision: Int }
  struct Envelope: Decodable { let data: ModelsReceipt }
  let revision: Int?
  let auditId: Int?
  let sameModel: Same?

  static func decode(_ body: Data) -> ModelsReceipt? { (try? JSONDecoder().decode(Envelope.self, from: body))?.data }
}

extension ModelsSnapshot {
  func revision(of target: ModelsTarget) -> Int? {
    switch target {
    case .newBot: newBot?.revision
    case .background(let job): background[job]?.revision
    case .fallback: fallback?.revision
    case .sameModel: fallback?.sameModel?.revision
    case .chat(let id): chats[id]?.revision ?? 0
    case .picker: picker?.revision
    }
  }
}

extension BackgroundJob {
  public var title: String {
    switch self {
    case .dream: "Dreaming"
    case .understanding: "Preparing requests"
    }
  }
}

extension PreferenceRequest {
  static func json(_ path: String, _ body: some Encodable) -> PreferenceRequest? {
    (try? JSONEncoder().encode(body)).map { PreferenceRequest(path: path, body: $0) }
  }
}

private struct ModelChoice: Encodable {
  let value: ModelRef?
  let expectedRevision: Int
  enum CodingKeys: CodingKey { case value, expectedRevision }
  func encode(to encoder: Encoder) throws {
    var fields = encoder.container(keyedBy: CodingKeys.self)
    try fields.encode(value, forKey: .value)
    try fields.encode(expectedRevision, forKey: .expectedRevision)
  }
}

private struct ChatChoice: Encodable {
  let botId: String
  let chatId: String
  let value: ModelRef?
  let expectedRevision: Int
  enum CodingKeys: CodingKey { case botId, chatId, setting, value, expectedRevision }
  func encode(to encoder: Encoder) throws {
    var fields = encoder.container(keyedBy: CodingKeys.self)
    try fields.encode(botId, forKey: .botId)
    try fields.encode(chatId, forKey: .chatId)
    try fields.encode("chat_model", forKey: .setting)
    try fields.encode(value, forKey: .value)
    try fields.encode(expectedRevision, forKey: .expectedRevision)
  }
}

private struct PickerChoice: Encodable {
  struct Lists: Encodable { let show: [String]; let hide: [String] }
  let value: Lists
  let expectedRevision: Int
}

private struct FallbackChoice: Encodable { let models: [ModelRef]; let expectedRevision: Int }

private struct UndoBody: Encodable {
  var botId: String?
  var chatId: String?
  let id: Int
  let expectedRevision: Int
}
