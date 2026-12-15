import BotroomContract
import Foundation

public enum GroupChange: Equatable, Sendable {
  case addBot(String)
  case removeBot(String)
  case addPerson(String)
  case removePerson(String)
  case keep(Bool)
  case leave
  case restore

  var action: String {
    switch self {
    case .addBot, .removeBot, .addPerson, .removePerson: "members"
    case .keep: "settings"
    case .leave: "leave"
    case .restore: "restore"
    }
  }

  func body(operationId: String) throws -> Data {
    let encoder = JSONEncoder()
    switch self {
    case .addBot(let id): return try encoder.encode(BotMember(botId: id, add: true, operationId: operationId))
    case .removeBot(let id): return try encoder.encode(BotMember(botId: id, add: false, operationId: operationId))
    case .addPerson(let key): return try encoder.encode(PersonMember(person: key, add: true, operationId: operationId))
    case .removePerson(let key): return try encoder.encode(PersonMember(person: key, add: false, operationId: operationId))
    case .keep(let value): return try encoder.encode(Components.Schemas.GroupSettings(operationId: operationId, persistent: value))
    case .leave, .restore: return try encoder.encode(Components.Schemas.GroupOperation(operationId: operationId))
    }
  }

  func landed(in group: GroupSummary?) -> Bool {
    guard let group else { return self == .leave }
    switch self {
    case .addBot(let id): return group.bots.contains(id)
    case .removeBot(let id): return !group.bots.contains(id)
    case .addPerson(let key): return group.people.contains { $0.key == key }
    case .removePerson(let key): return !group.people.contains { $0.key == key }
    case .keep(let value): return group.persistent == value
    case .leave: return false
    case .restore: return !group.archived
    }
  }

  private struct BotMember: Encodable { let botId: String; let add: Bool; let operationId: String }
  private struct PersonMember: Encodable { let person: String; let add: Bool; let operationId: String }
}
