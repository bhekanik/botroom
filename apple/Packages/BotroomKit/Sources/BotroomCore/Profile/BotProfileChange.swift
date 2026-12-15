import BotroomContract
import Foundation

public enum BotProfileTarget: Hashable, Sendable { case name, formerName(String), face, instructions, model, sharing, clear, delete, mentions }

public enum BotProfileChange: Equatable, Sendable {
  case rename(String)
  case release(String)
  case face(FaceRecord?)
  case instructions(String)
  case model(ModelRef)
  case share(person: String, name: String, shared: Bool)

  public var target: BotProfileTarget {
    switch self {
    case .rename: .name
    case .release(let name): .formerName(name)
    case .face: .face
    case .instructions: .instructions
    case .model: .model
    case .share: .sharing
    }
  }

  var key: BotSettingKey? {
    switch self {
    case .rename, .release: .name
    case .instructions: .responsibility
    case .model: .model
    case .face: .face
    case .share: nil
    }
  }

  var needsRevision: Bool {
    switch self {
    case .rename, .release, .instructions, .model: true
    case .face, .share: false
    }
  }

  func words(_ bot: BotProfile) -> String {
    switch self {
    case .rename(let name): "Renamed to \(name)"
    case .release(let name): "Released “\(name)”"
    case .face: "Face updated"
    case .instructions: "Instructions saved"
    case .model: "Default model changed"
    case .share(_, let name, let shared): shared ? "Shared \(bot.name) with \(name)" : "Stopped sharing \(bot.name) with \(name)"
    }
  }

  func matches(_ bot: BotProfile) -> Bool {
    switch self {
    case .rename(let name): bot.name == name
    case .release(let name): !bot.formerNames.contains(name)
    case .face(let face): face.map { bot.face == $0 && bot.faceCustom == true } ?? (bot.faceCustom == false)
    case .instructions(let text): bot.instructions == text
    case .model(let ref): bot.model == ref
    case .share(let person, _, let shared): (bot.access?.sharedWith.contains { $0.id == person } ?? false) == shared
    }
  }

  func sameStart(_ a: BotProfile, _ b: BotProfile) -> Bool {
    switch self {
    case .rename, .release: a.name == b.name && a.formerNames == b.formerNames
    case .instructions: a.instructions == b.instructions
    case .model: a.model == b.model
    case .face, .share: true
    }
  }

  func request(botId: String, chatId: String?, revision: Int?) -> PreferenceRequest? {
    let bot = BotPaths.bot(botId)
    switch self {
    case .rename(let name):
      return .json("\(bot)/rename", Components.Schemas.BotRename(expectedRevision: revision, name: name))
    case .release(let name):
      return .json("\(bot)/names/release", Components.Schemas.AliasRelease(expectedRevision: revision, name: name))
    case .face(let face):
      return .json("\(bot)/face", FaceBody(face: face))
    case .instructions(let text):
      return .json("/api/v1/preferences/change", SettingBody(botId: botId, chatId: chatId, setting: "responsibility", expectedRevision: revision, value: text))
    case .model(let ref):
      return .json("/api/v1/preferences/change", SettingBody(botId: botId, chatId: chatId, setting: "model", expectedRevision: revision, value: ref))
    case .share(let person, _, let shared):
      return .json("\(bot)/share", Components.Schemas.BotShare(operationId: CommandClient.newOperationId(), person: person, shared: shared))
    }
  }

  func undo(_ receipt: BotProfileReceipt, from bot: BotProfile) -> BotProfileUndo? {
    let id: Int? = switch self {
    case .instructions, .model: receipt.revision
    case .rename, .release, .face: receipt.auditId
    case .share: nil
    }
    guard let id, let key else { return nil }
    return BotProfileUndo(target: target, key: key, id: id, revision: receipt.revision ?? id, before: bot)
  }
}

public struct BotProfileUndo: Equatable, Sendable {
  let target: BotProfileTarget
  let key: BotSettingKey
  let id: Int
  let revision: Int
  let before: BotProfile

  func matches(_ bot: BotProfile) -> Bool {
    switch key {
    case .name: bot.name == before.name && bot.formerNames == before.formerNames
    case .responsibility: bot.instructions == before.instructions
    case .model: bot.model == before.model
    case .face: bot.face == before.face && bot.faceCustom == before.faceCustom
    }
  }

  func request(botId: String, chatId: String?) -> PreferenceRequest? {
    let scoped = key == .responsibility || key == .model
    return .json("/api/v1/preferences/undo", UndoBody(botId: botId, chatId: scoped ? chatId : nil, id: id, expectedRevision: revision))
  }
}

struct BotProfileReceipt: Decodable, Sendable {
  struct Envelope: Decodable { let data: BotProfileReceipt }
  let auditId: Int?
  let revision: Int?
  let formerName: String?
  let mentions: [BotMention]?

  static func decode(_ body: Data) -> BotProfileReceipt? { (try? JSONDecoder().decode(Envelope.self, from: body))?.data }
}

enum BotPaths {
  static func bot(_ id: String) -> String { "/api/v1/bots/\(CommandClient.part(id))" }
}

private struct FaceBody: Encodable {
  let face: FaceRecord?
  enum CodingKeys: CodingKey { case face }
  func encode(to encoder: Encoder) throws {
    var fields = encoder.container(keyedBy: CodingKeys.self)
    try fields.encode(face, forKey: .face)
  }
}

private struct SettingBody<Value: Encodable>: Encodable {
  let botId: String
  let chatId: String?
  let setting: String
  let expectedRevision: Int?
  let value: Value
}

private struct UndoBody: Encodable {
  let botId: String
  let chatId: String?
  let id: Int
  let expectedRevision: Int
}
