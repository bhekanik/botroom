import Foundation
import Observation

public struct BuiltInSkill: Equatable, Identifiable, Sendable, Decodable {
  public struct Version: Equatable, Identifiable, Sendable, Decodable {
    public let version: String
    let origin: String
    public var id: String { version }
    public var label: String { "\(version) · \(origin)" }
  }
  public struct Global: Equatable, Sendable, Decodable {
    public let enabled: Bool
    public let version: String
  }
  public let id: String
  public let name: String
  public let description: String
  public let enabled: Bool
  public let version: String
  public let versions: [Version]
  public let inherited: Bool?
  public let global: Global?
  let detail: WireValue

  public var status: String { "\(enabled ? "On" : "Off") · \(version)" }
  public var place: String { "\(inherited == false ? "Override for this bot" : "Inherited") · \(version)" }
  public var guidance: String { detail["body"]?.text ?? "" }
  public var overrideText: String { detail["origin"]?.text == "owner-imported" ? guidance : "" }
  public var raw: String { detail.printed() }
}

public struct BuiltInSkills: Equatable, Sendable {
  public let skills: [BuiltInSkill]
  let revision: Int
  let globalRevision: Int
  let audit: [WireValue]
  private let guide: WireValue
  private let runs: WireValue

  public func skill(_ id: String) -> BuiltInSkill? { skills.first { $0.id == id } }
  public var canRevert: Bool { latestEdit != nil && !skills.isEmpty }
  public var diagnostics: String { WireValue.printed([("appGuide", guide), ("recentRuns", runs), ("audit", .list(audit))]) }

  var latestEdit: Int? { audit.first?["id"]?.integer }
  func latest(_ field: String) -> String? { audit.first?[field]?.text }

  func edited(since before: BuiltInSkills) -> Bool { revision == before.revision + 1 && latestEdit != nil && latestEdit != before.latestEdit }

  static func decode(_ body: Data) -> BuiltInSkills? {
    struct Wire: Decodable {
      let revision: Int
      let globalRevision: Int
      let skills: [BuiltInSkill]
      let audit: [WireValue]
      let runs: WireValue
      let appGuide: WireValue
    }
    return ServiceEnvelope<Wire>.decode(body).map {
      BuiltInSkills(skills: $0.skills, revision: $0.revision, globalRevision: $0.globalRevision, audit: $0.audit, guide: $0.appGuide, runs: $0.runs)
    }
  }
}

@MainActor @Observable
public final class BuiltInSkillsStore {
  public enum Change: Equatable, Sendable {
    case enabled(Bool), version(String), text(String), reset, revert
  }

  public static let textLimit = 8192
  public static let help = "Optional guidance only. Skills never change permissions, tools or what a computer can do."

  public let page: ServicePage<BuiltInSkills>
  public let botId: String?
  public private(set) var pendingChange: Change?
  public private(set) var notice: String?
  public var value: BuiltInSkills? { page.value }

  init(_ account: ServiceAccount) {
    botId = nil
    page = ServicePage(account: account, path: "/api/v1/skills", unreadable: "Couldn’t load these skills. Try again.", decode: BuiltInSkills.decode)
  }

  init(_ account: ServiceAccount, botId: String, chatId: @escaping @MainActor () -> String?) {
    self.botId = botId
    page = ServicePage(account: account, read: { account in
      var query = "bot=\(PreferenceRequest.part(botId))"
      if let chat = await chatId() { query += "&chat=\(PreferenceRequest.part(chat))" }
      return await account.reply("/api/v1/skills?\(query)", unreadable: "Couldn’t load skills.", decode: BuiltInSkills.decode)
    }, decode: BuiltInSkills.decode)
  }

  func suspend() { page.suspend(); pendingChange = nil; notice = nil }
  public func dismissNotice() { notice = nil }

  public static func key(_ id: String) -> String { "skill:\(id)" }

  @discardableResult public func revertLatest() async -> Bool {
    guard let first = value?.skills.first else { return false }
    let ok = await change(first.id, .revert)
    if ok { notice = "Reverted the latest skill change" }
    return ok
  }

  @discardableResult public func change(_ id: String, _ change: Change) async -> Bool {
    guard let value, value.skill(id) != nil else { return false }
    var body = Body(botId: botId, id: id, expectedRevision: value.revision, expectedGlobalRevision: value.globalRevision)
    switch change {
    case .enabled(let on): body.enabled = on
    case .version(let version): body.version = version
    case .text(let text): body.text = text
    case .reset: body.reset = true
    case .revert:
      guard let latest = value.latestEdit else { return false }
      body.revert = latest
    }
    notice = nil
    pendingChange = change
    defer { pendingChange = nil }
    return await page.change(Self.key(id), .service("/api/v1/skills/change", body), decode: { _ in true }, adopt: { _ in nil }) { before, now in
      Self.landed(id, change, before, now)
    } != nil
  }

  private struct Body: Encodable {
    let botId: String?
    let id: String
    let expectedRevision: Int
    let expectedGlobalRevision: Int
    var enabled: Bool?
    var version: String?
    var text: String?
    var reset: Bool?
    var revert: Int?
  }

  private static func landed(_ id: String, _ change: Change, _ before: BuiltInSkills, _ now: BuiltInSkills) -> Bool {
    guard let skill = now.skill(id) else { return false }
    switch change {
    case .enabled(let on): return skill.enabled == on
    case .version(let version): return skill.version == version
    case .text(let text): return now.edited(since: before) && skill.guidance == text
    case .reset:
      guard now.edited(since: before), let after = now.latest("afterValue"),
            let choices = try? JSONDecoder().decode([String: WireValue].self, from: Data(after.utf8)) else { return false }
      return choices[id] == nil
    case .revert: return now.edited(since: before) && before.latest("beforeValue") != nil && now.latest("afterValue") == before.latest("beforeValue")
    }
  }
}
