import Foundation

public struct MemoryNote: Decodable, Equatable, Identifiable, Sendable {
  public let id: String
  public let revision: Int
  public let title: String
  public let body: String
  public let type: String
  public let tags: [String]
  public let scope: String
  public let editable: Bool
  let wire: [String: WireValue]

  public init(from decoder: Decoder) throws {
    let wire = try decoder.singleValueContainer().decode([String: WireValue].self)
    guard let id = wire["id"]?.text, !id.isEmpty, let revision = wire["revision"]?.integer, let title = wire["title"]?.text,
          let body = wire["body"]?.text, let editable = wire["editable"]?.flag else {
      throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Not a note"))
    }
    self.id = id
    self.revision = revision
    self.title = title
    self.body = body
    self.editable = editable
    self.wire = wire
    type = wire["type"]?.text ?? ""
    tags = wire["tags"]?.list?.compactMap(\.text) ?? []
    scope = wire["scope"]?.text ?? ""
  }

  public var shared: String? { scope.isEmpty || scope == "private" ? nil : scope }

  public var line: String {
    let kind = Self.kindLabel(type)
    let shown = tags.map { Self.titled($0.split(separator: "/").last.map(String.init) ?? $0) }.filter { !$0.isEmpty }
    return [kind, shown.joined(separator: ", ")].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  public var provenance: String {
    WireValue.printed(["citation", "revision", "observed", "eventTime", "claim", "confidence", "sources", "links"].compactMap { key in
      wire[key].map { (key, $0) }
    })
  }

  static let kinds = ["fact": "Fact", "concept": "Idea", "project": "Project", "synthesis": "Summary"]

  public static func kindLabel(_ type: String) -> String { kinds[type] ?? titled(type) }

  static func titled(_ word: String) -> String {
    let spaced = word.replacing(/[-_]+/, with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    var start = true
    return String(spaced.map { letter in
      defer { start = !(letter.isLetter || letter.isNumber) }
      return start && letter.isLetter ? Character(letter.uppercased()) : letter
    })
  }
}

public struct MemoryDraft: Equatable, Sendable {
  public static let types = ["fact", "concept", "project", "synthesis"]
  public static let titleLimit = 120
  public static let bodyLimit = 8000
  public static let tagsLimit = 1600
  static let carried = ["claim", "links", "eventTime", "validFrom", "validUntil", "confidence", "sensitivity"]

  public var title: String
  public var body: String
  public var type: String
  public var tags: String

  public init(_ note: MemoryNote? = nil) {
    title = note?.title ?? ""
    body = note?.body ?? ""
    type = note.map { $0.type.isEmpty ? "fact" : $0.type } ?? "fact"
    tags = note?.tags.joined(separator: ", ") ?? ""
  }

  public var complete: Bool { ![title, body].contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }

  var tagList: [String] {
    tags.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
  }

  func request(_ note: MemoryNote?) -> MemorySaveBody {
    var fields: [String: WireValue] = [:]
    for key in Self.carried { fields[key] = note?.wire[key] }
    fields["title"] = .text(title)
    fields["body"] = .text(body)
    fields["type"] = .text(type)
    fields["tags"] = .list(tagList.map(WireValue.text))
    return MemorySaveBody(id: note?.id, expectedRevision: note?.revision, note: fields)
  }

  func matches(_ note: MemoryNote) -> Bool {
    note.title == title.trimmingCharacters(in: .whitespacesAndNewlines) && note.body == body && note.type == type && note.tags == tagList
  }
}

struct MemorySaveBody: Encodable, Sendable {
  let id: String?
  let expectedRevision: Int?
  let note: [String: WireValue]
}
