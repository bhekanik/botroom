import Foundation

public struct SkillFile: Codable, Equatable, Sendable {
  public let path: String
  public let text: String
}

public struct SkillScope: Codable, Equatable, Sendable {
  public var all: Bool
  public var bots: [String: Bool]

  public init(all: Bool, bots: [String: Bool] = [:]) {
    self.all = all
    self.bots = bots
  }

  public var everyBot: Bool { all && !bots.values.contains(false) }
  public func includes(_ botId: String) -> Bool { bots[botId] ?? all }
}

public struct SkillVersion: Equatable, Sendable {
  public let name: String
  public let description: String
  public let body: String
  public let files: [SkillFile]
}

public struct SkillAsk: Equatable, Sendable {
  public let draft: SkillEdit
  public let before: SkillVersion?
  public let bots: [RosterBot]

  public var updates: Bool { before != nil }

  public func audience(_ scope: SkillScope) -> String {
    if scope.everyBot { return "every bot of yours" }
    let names = bots.filter { scope.includes($0.id) }.map(\.name)
    return names.isEmpty ? "no bot yet" : names.joined(separator: ", ")
  }
}

public struct SkillEdit: Codable, Equatable, Sendable {
  public static let nameLimit = 80
  public static let descriptionLimit = 1024
  public static let bodyLimit = 81_920

  public var name: String
  public var description: String
  public var body: String
  public var files: [SkillFile]
  public var scope: SkillScope

  public var bodyBytes: Int { body.utf8.count }

  public var problem: String? {
    if [name, description, body].contains(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
      return "A skill needs a name, a description and instructions."
    }
    let length = description.utf16.count
    if length > Self.descriptionLimit { return "Description is \(Self.grouped(length)) characters; the limit is \(Self.grouped(Self.descriptionLimit)). Shorten it." }
    if bodyBytes > Self.bodyLimit { return "Instructions are \(Self.grouped(bodyBytes)) bytes; the limit is \(Self.grouped(Self.bodyLimit))." }
    return nil
  }

  public var bodySize: String { "\(Self.grouped(bodyBytes)) / \(Self.grouped(Self.bodyLimit)) bytes" }

  public func sameText(as other: SkillEdit) -> Bool {
    name == other.name && description == other.description && body == other.body && files == other.files
  }

  public func changes(from draft: SkillEdit) -> SkillChanges? {
    guard self != draft else { return nil }
    return SkillChanges(name: name == draft.name ? nil : name, description: description == draft.description ? nil : description,
                        body: body == draft.body ? nil : body, files: files == draft.files ? nil : files, scope: scope == draft.scope ? nil : scope)
  }

  public var entry: String { (try? JSONEncoder().encode(self)).flatMap { String(data: $0, encoding: .utf8) } ?? "" }

  public init?(entry: String) {
    guard let edit = try? JSONDecoder().decode(SkillEdit.self, from: Data(entry.utf8)) else { return nil }
    self = edit
  }

  init(name: String, description: String, body: String, files: [SkillFile], scope: SkillScope) {
    self.name = name
    self.description = description
    self.body = body
    self.files = files
    self.scope = scope
  }

  private static func grouped(_ number: Int) -> String { number.formatted(.number) }
}

public struct SkillChanges: Encodable, Equatable, Sendable {
  public let name: String?
  public let description: String?
  public let body: String?
  public let files: [SkillFile]?
  public let scope: SkillScope?
}
