import Foundation

extension SkillFile: Identifiable {
  public var id: String { path }
  public var bytes: Int { text.utf8.count }
  public var help: String {
    let inert = path.range(of: #"^scripts/|\.(sh|py|js|mjs|ts|rb|ps1|bat)$"#, options: [.regularExpression, .caseInsensitive]) != nil
    return "\(SkillLimits.number(bytes)) bytes\(inert ? " · stored as text, never run" : "")"
  }
}

public struct SkillBundleFile: Equatable, Identifiable, Sendable, Decodable {
  public enum Kind: String, CaseIterable, Sendable {
    case reference, script, asset, other

    public var label: String {
      switch self {
      case .reference: "References"
      case .script: "Scripts"
      case .asset: "Assets"
      case .other: "Other"
      }
    }

    public var note: String {
      switch self {
      case .script: "Stored, never run"
      case .asset: "Stored, never shown to a bot"
      case .reference, .other: "A bot can read it"
      }
    }

    public var symbol: String {
      switch self {
      case .reference: "doc.text"
      case .script: "chevron.left.forwardslash.chevron.right"
      case .asset: "photo"
      case .other: "doc"
      }
    }
  }

  public let path: String
  public let bytes: Int
  private let kind: String
  public var id: String { path }
  public var type: Kind { Kind(rawValue: kind) ?? .other }
  public var folder: String? { path.contains("/") ? String(path.prefix { $0 != "/" }) : nil }
  public var name: String { folder.map { String(path.dropFirst($0.count + 1)) } ?? path }
}

public struct MySkill: Equatable, Identifiable, Sendable, Decodable {
  struct File: Equatable, Sendable, Decodable { let path: String; let bytes: Int }
  struct Bundle: Equatable, Sendable, Decodable { let files: Int; let bytes: Int }

  public let id: String
  public let slug: String
  public let modelId: String
  public let name: String
  public let description: String
  public let state: String
  public let revision: Int
  public let version: Int
  public let scope: SkillScope
  let bytes: Int
  let files: [File]
  let bundle: Bundle

  public var isActive: Bool { state == "active" }
  public var isDeleted: Bool { state == "archived" }

  public func summary(botCount: Int) -> String {
    let place: String
    if !isActive { place = "Off" }
    else if scope.all { place = scope.bots.values.contains(false) ? "On, except some bots" : "On for every bot" }
    else { place = "On for \(scope.bots.values.filter { $0 }.count) of \(botCount) bots" }
    let count = files.count + bundle.files
    return "\(place) · v\(version)\(count > 0 ? " · \(SkillLimits.files(count))" : "")"
  }
}

public struct MySkills: Equatable, Sendable {
  public let skills: [MySkill]

  public var live: [MySkill] { skills.filter { !$0.isDeleted } }
  public var deleted: [MySkill] { skills.filter(\.isDeleted) }
  public func skill(named name: String) -> MySkill? {
    let slug = SkillLimits.slug(name)
    return skills.first { $0.slug == slug }
  }

  static func decode(_ body: Data) -> MySkills? {
    struct Wire: Decodable { let skills: [MySkill] }
    return ServiceEnvelope<Wire>.decode(body).map { MySkills(skills: $0.skills) }
  }
}

public struct MySkillDetail: Equatable, Sendable, Decodable {
  public struct Version: Equatable, Identifiable, Sendable, Decodable {
    public let n: Int
    public let source: String
    let created: Double
    public var id: Int { n }
    public var date: Date { Date(timeIntervalSince1970: created / 1000) }
  }
  public struct Audit: Equatable, Identifiable, Sendable, Decodable {
    public let id: Int
    public let action: String
    public let revision: Int
    let created: Double
    public var date: Date { Date(timeIntervalSince1970: created / 1000) }
  }

  public let skill: MySkill
  public let body: String
  public let files: [SkillFile]
  public let bundleFiles: [SkillBundleFile]
  public let metadata: [SkillMetadata]
  public let versions: [Version]
  public let audit: [Audit]

  private enum CodingKeys: CodingKey { case body, fileText, bundleFiles, metadata, versions, audit }

  public init(from decoder: Decoder) throws {
    skill = try MySkill(from: decoder)
    let fields = try decoder.container(keyedBy: CodingKeys.self)
    body = try fields.decode(String.self, forKey: .body)
    files = try fields.decode([SkillFile].self, forKey: .fileText)
    bundleFiles = try fields.decode([SkillBundleFile].self, forKey: .bundleFiles)
    metadata = SkillMetadata.rows(try fields.decode([String: WireValue].self, forKey: .metadata))
    versions = try fields.decode([Version].self, forKey: .versions)
    audit = try fields.decode([Audit].self, forKey: .audit)
  }
}

public struct SkillMetadata: Equatable, Identifiable, Sendable {
  public let key: String
  public let value: String
  public var id: String { key }

  static func rows(_ fields: [String: WireValue]) -> [SkillMetadata] {
    fields.sorted { $0.key < $1.key }.map { SkillMetadata(key: $0.key, value: $0.value.text ?? $0.value.printed()) }
  }
}

public enum SkillLimits {
  public static let name = SkillEdit.nameLimit
  public static let description = SkillEdit.descriptionLimit
  public static let body = SkillEdit.bodyLimit
  public static let file = 65_536
  public static let files = 8
  static let picked = 40
  static let total = 262_144
  static let upload = 32 * 1024 * 1024
  static let importFile = 10 * 1024 * 1024
  static let importTotal = 25 * 1024 * 1024
  static let tooManyFiles = "A skill keeps at most \(files) support files."

  public static func number(_ value: Int, locale: Locale = .current) -> String { value.formatted(.number.locale(locale)) }
  public static func files(_ count: Int) -> String { "\(number(count)) \(count == 1 ? "file" : "files")" }

  public static func size(_ bytes: Int) -> String {
    if bytes < 1024 { return "\(number(bytes)) bytes" }
    return bytes < 1024 * 1024 ? "\(number((bytes + 1023) / 1024)) KB" : megabytes(bytes)
  }

  static func megabytes(_ bytes: Int, locale: Locale = .current) -> String {
    let digits = bytes < 1024 * 1024 ? 2 : 1
    return "\((Double(bytes) / 1_048_576).formatted(.number.locale(locale).precision(.fractionLength(0...digits)))) MB"
  }

  static func slug(_ name: String) -> String {
    let plain = String(String.UnicodeScalarView(name.decomposedStringWithCompatibilityMapping.unicodeScalars.filter { !(0x300...0x36f).contains($0.value) })).lowercased()
    let dashed = plain.replacing(/[^a-z0-9]+/, with: "-").trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    var cut = String(dashed.prefix(64))
    while cut.hasSuffix("-") { cut.removeLast() }
    return cut
  }
}
