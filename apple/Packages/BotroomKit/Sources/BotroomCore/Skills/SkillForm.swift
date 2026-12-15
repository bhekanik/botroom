import Foundation
import Observation

public struct SkippedSkillFile: Equatable, Sendable, Decodable {
  public let path: String
  public let reason: String
}

public struct ParsedSkill: Equatable, Sendable, Decodable {
  let name: String
  let description: String
  let body: String
  let files: [SkillFile]
  public let warnings: [String]
  let skipped: [SkippedSkillFile]
  private let metadata: [String: WireValue]

  var metadataFields: [String: WireValue] { metadata }
  public var metadataRows: [SkillMetadata] { SkillMetadata.rows(metadata) }
}

public struct SkillImport: Equatable, Sendable, Decodable {
  let importId: String
  let name: String
  let description: String
  let body: String
  public let files: [SkillBundleFile]
  public let warnings: [String]
  let skipped: [SkippedSkillFile]
  private let metadata: [String: WireValue]

  public var metadataRows: [SkillMetadata] { SkillMetadata.rows(metadata) }
}

struct SkillContent: Equatable, Sendable {
  let name: String
  let description: String
  let body: String
  let files: [SkillFile]

  var identity: String { ([name, description, body] + files.flatMap { [$0.path, $0.text] }).map { "\($0.utf8.count):\($0)" }.joined() }
  var savedDescription: String { description.replacing(/\s*\n\s*/, with: " ") }

  func matches(_ saved: MySkillDetail) -> Bool {
    saved.skill.description == savedDescription && saved.body == Self.plain(body) && saved.files.map(\.path) == files.map(\.path)
      && zip(saved.files, files).allSatisfy { $0.text == Self.plain($1.text) }
  }

  private static func plain(_ text: String) -> String {
    var text = text
    if text.unicodeScalars.first?.value == 0xfeff { text.unicodeScalars.removeFirst() }
    return text.replacing("\r\n", with: "\n").replacing("\r", with: "\n")
  }
}

@MainActor @Observable
public final class SkillForm {
  public enum Kind: Equatable, Sendable {
    case new, waiting, parsed(ParsedSkill), bundle(SkillImport), edit(String)
  }

  public private(set) var kind: Kind
  public var name = ""
  public var description = ""
  public var body = ""
  public private(set) var files: [SkillFile] = []
  public private(set) var skipped: [SkippedSkillFile] = []
  public private(set) var problem: String?
  public private(set) var isStale = false
  private(set) var revision = 0
  private var opened: SkillContent?
  @ObservationIgnored private var last: (key: String, id: String)?

  public init(importing: Bool = false) { kind = importing ? .waiting : .new }

  public init(_ detail: MySkillDetail) {
    kind = .edit(detail.skill.id)
    load(detail)
  }

  public var isWaiting: Bool { kind == .waiting }
  public var isNew: Bool { if case .edit = kind { false } else { true } }
  public var bundle: SkillImport? { if case .bundle(let preview) = kind { preview } else { nil } }
  public var warnings: [String] {
    switch kind {
    case .parsed(let parsed): parsed.warnings
    case .bundle(let preview): preview.warnings
    case .new, .waiting, .edit: []
    }
  }
  public var metadata: [SkillMetadata] {
    switch kind {
    case .parsed(let parsed): parsed.metadataRows
    case .bundle(let preview): preview.metadataRows
    case .new, .waiting, .edit: []
    }
  }
  public var notImported: String? {
    guard bundle == nil, !skipped.isEmpty else { return nil }
    return "Not imported: \(skipped.map { "\($0.path) (\($0.reason))" }.joined(separator: ", "))"
  }

  public var descriptionLength: Int { description.utf16.count }
  public var bodyBytes: Int { body.utf8.count }
  public var descriptionTooLong: Bool { descriptionLength > SkillLimits.description }
  public var bodyTooLong: Bool { bodyBytes > SkillLimits.body }
  public var canAddFiles: Bool { files.count < SkillLimits.files }

  var content: SkillContent {
    SkillContent(name: Self.trimmed(name), description: Self.trimmed(description), body: body, files: files)
  }

  public var isChanged: Bool { opened.map { $0 != typed } ?? true }

  public var canSave: Bool {
    !isWaiting && !isStale && isChanged && ![name, description, body].contains { Self.trimmed($0).isEmpty } && !descriptionTooLong && !bodyTooLong
      && bodyBytes + files.reduce(0) { $0 + $1.bytes } <= SkillLimits.total
  }

  public func take(_ parsed: ParsedSkill, skipped left: [SkippedSkillFile]) {
    kind = .parsed(parsed)
    name = parsed.name; description = parsed.description; body = parsed.body; files = parsed.files
    skipped = left + parsed.skipped
  }

  public func take(_ preview: SkillImport, skipped left: [SkippedSkillFile]) {
    kind = .bundle(preview)
    name = preview.name; description = preview.description; body = preview.body; files = []
    skipped = left + preview.skipped
  }

  public func add(_ picked: PickedSkillFiles) {
    problem = nil
    let known = Set(files.map { $0.path.lowercased() })
    let fresh = picked.files.filter { $0.path.lowercased() != "skill.md" && !known.contains($0.path.lowercased()) }
    if files.count + fresh.count > SkillLimits.files { problem = SkillLimits.tooManyFiles } else { files += fresh }
    skipped = picked.skipped
  }

  public func remove(_ file: SkillFile) { files.removeAll { $0.path == file.path } }

  public func reload(_ detail: MySkillDetail) {
    isStale = false
    problem = nil
    load(detail)
  }

  public func follow(_ detail: MySkillDetail) {
    guard !isNew, detail.skill.revision != revision else { return }
    if isChanged { markStale() } else { reload(detail) }
  }

  var typed: SkillContent { SkillContent(name: name, description: description, body: body, files: files) }
  func saved(_ typed: SkillContent) { opened = typed }
  func markStale() { isStale = true }
  func advance(from: Int, to: Int?) { if revision == from, let to { revision = to } }

  func actionId(_ key: String) -> String {
    if last?.key != key { last = (key, Self.newActionId()) }
    return last!.id
  }

  static func newActionId() -> String { "app-\(UUID().uuidString.lowercased())" }

  private func load(_ detail: MySkillDetail) {
    name = detail.skill.name; description = detail.skill.description; body = detail.body; files = detail.files
    revision = detail.skill.revision
    opened = typed
  }

  private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}
