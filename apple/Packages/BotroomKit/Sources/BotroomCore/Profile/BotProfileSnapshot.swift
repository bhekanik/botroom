import Foundation

public struct BotSharee: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String?
}

public struct BotAccess: Equatable, Sendable {
  public let mine: Bool
  public let owner: String?
  public let sharedWith: [BotSharee]
}

public struct WorkspacePerson: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let email: String?
  public let you: Bool
}

public struct BotProfile: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let formerNames: [String]
  public let instructions: String
  public let model: ModelRef
  public let face: FaceRecord?
  public let faceCustom: Bool?
  public let access: BotAccess?
}

public struct BotProfileSnapshot: Equatable, Sendable {
  public let bot: BotProfile?
  public let workspaceOwner: Bool
  public let people: [WorkspacePerson]
  public let models: ModelsSnapshot
  public var safety: BotSafety? = nil
  public var workCount: Int? = nil
  public var noteCount: Int? = nil
  let revisions: [String: Int]?

  public var mine: Bool { bot?.access?.mine ?? workspaceOwner }
  public var canEditFace: Bool { mine && bot?.faceCustom != nil }
  public var otherPeople: [WorkspacePerson] { people.filter { !$0.you } }

  public func revision(of key: BotSettingKey) -> Int? {
    guard let revisions, let bot else { return nil }
    return revisions["\(key.rawValue):\(bot.id)"] ?? 0
  }

  func without() -> BotProfileSnapshot {
    BotProfileSnapshot(bot: nil, workspaceOwner: workspaceOwner, people: people, models: models, revisions: revisions)
  }
}

public enum BotSettingKey: String, Sendable { case name, responsibility, model, face }

extension BotProfileSnapshot {
  static func decode(_ body: Data, botId: String, readChat: Bool) -> BotProfileSnapshot? {
    guard let data = try? JSONDecoder().decode(BotWorkspaceWire.self, from: body).data, let models = ModelsSnapshot.decode(body) else { return nil }
    let revisions = readChat ? data.audit.map { Dictionary($0.map { ($0.setting, $0.id) }, uniquingKeysWith: max) } : nil
    return BotProfileSnapshot(bot: data.bots.first { $0.id == botId }?.profile, workspaceOwner: models.owner, people: data.people,
                              models: models, safety: BotSafety.decode(body, botId: botId),
                              workCount: readChat ? data.workCount : nil, noteCount: readChat ? data.noteCount : nil, revisions: revisions)
  }
}

struct BotWorkspaceWire: Decodable {
  struct Body: Decodable {
    let bots: [Bot]
    let people: [WorkspacePerson]
    let workCount: Int?
    let noteCount: Int?
    let audit: [Audit]?
    let preferred: Preferred?
    let starterBotSeeded: Bool?

    enum CodingKeys: CodingKey { case bots, people, work, knowledge, preferenceAudit, preferred, starterBotSeeded }
    init(from decoder: Decoder) throws {
      let fields = try decoder.container(keyedBy: CodingKeys.self)
      bots = try fields.decode([Tolerant<Bot>].self, forKey: .bots).compactMap(\.row)
      people = ((try? fields.decodeIfPresent([Tolerant<Person>].self, forKey: .people)) ?? []).compactMap { $0.row?.person }
      workCount = try? fields.nestedUnkeyedContainer(forKey: .work).count
      noteCount = try? fields.nestedUnkeyedContainer(forKey: .knowledge).count
      audit = (try? fields.decodeIfPresent([Tolerant<Audit>].self, forKey: .preferenceAudit))?.compactMap(\.row)
      preferred = try? fields.decodeIfPresent(Preferred.self, forKey: .preferred)
      starterBotSeeded = try? fields.decodeIfPresent(Bool.self, forKey: .starterBotSeeded)
    }
  }
  struct Tolerant<Row: Decodable>: Decodable {
    let row: Row?
    init(from decoder: Decoder) throws { row = try? Row(from: decoder) }
  }
  struct Audit: Decodable { let id: Int; let setting: String }
  struct Preferred: Decodable { let provider: String; let id: String; let name: String? }
  struct Person: Decodable {
    let key: String
    let name: String
    let email: String?
    let you: Bool?
    var person: WorkspacePerson { WorkspacePerson(id: key, name: name, email: email, you: you ?? false) }
  }
  struct Access: Decodable {
    struct Sharee: Decodable { let key: String; let name: String? }
    let mine: Bool
    let owner: String?
    let sharedWith: [Sharee]?
    var access: BotAccess {
      BotAccess(mine: mine, owner: owner, sharedWith: (sharedWith ?? []).map { BotSharee(id: $0.key, name: $0.name) })
    }
  }
  struct Bot: Decodable {
    let id: String
    let profile: BotProfile

    enum CodingKeys: CodingKey { case id, name, formerNames, instructions, provider, model, face, faceCustom, access }
    init(from decoder: Decoder) throws {
      let fields = try decoder.container(keyedBy: CodingKeys.self)
      id = try fields.decode(String.self, forKey: .id)
      profile = BotProfile(
        id: id, name: try fields.decode(String.self, forKey: .name),
        formerNames: (try? fields.decodeIfPresent([String].self, forKey: .formerNames)) ?? [],
        instructions: (try? fields.decodeIfPresent(String.self, forKey: .instructions)) ?? "",
        model: ModelRef(provider: (try? fields.decodeIfPresent(String.self, forKey: .provider)) ?? "",
                        model: (try? fields.decodeIfPresent(String.self, forKey: .model)) ?? ""),
        face: try? fields.decodeIfPresent(FaceRecord.self, forKey: .face),
        faceCustom: try? fields.decodeIfPresent(Bool.self, forKey: .faceCustom),
        access: (try? fields.decodeIfPresent(Access.self, forKey: .access))?.access)
    }
  }
  let data: Body
}
