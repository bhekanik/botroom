import Foundation
import Observation

public enum SkillCommand: String, Sendable { case enable, disable, archive, restore }

public enum SkillSaved: Equatable, Sendable {
  case made(String), updated(String), saved
}

@MainActor @Observable
public final class MySkillsStore {
  public struct Deleted: Equatable, Sendable {
    public let name: String
    let id: String
    let revision: Int
    let actionId: String
    public var words: String { "\(name) deleted" }
  }

  public enum Key {
    public static let create = "create"
    public static let save = "save"
    public static let state = "state"
    public static let scope = "scope"
    public static func version(_ n: Int) -> String { "version:\(n)" }
    public static func restore(_ id: String) -> String { "restore:\(id)" }
    public static func update(_ id: String) -> String { "update:\(id)" }
  }

  public static let stale = "This skill changed somewhere else. Reload to see the latest; your unsaved edits will be dropped."

  public let page: ServicePage<MySkills>
  public private(set) var deleted: Deleted?
  public private(set) var notice: String?
  public var value: MySkills? { page.value }

  private let account: ServiceAccount
  private var details: [String: ServicePage<MySkillDetail>] { get { held.pages } set { held.pages = newValue } }
  @ObservationIgnored private let held = Held()
  private static let root = "/api/v1/skills/mine"
  private static let unreadable = "Couldn’t confirm the saved skill. Reload skills before trying again."

  private final class Held {
    var pages: [String: ServicePage<MySkillDetail>] = [:]
    var choices: [String: String] = [:]
  }

  init(_ account: ServiceAccount) {
    self.account = account
    page = ServicePage(account: account, path: Self.root, unreadable: "Couldn’t load your skills. Try again.", decode: MySkills.decode)
  }

  func suspend() {
    page.suspend()
    for detail in details.values { detail.suspend() }
    deleted = nil
    notice = nil
  }

  func activate() {
    page.activate()
    for detail in details.values { detail.activate() }
  }

  func invalidate() async {
    await page.invalidate()
    for detail in details.values { await detail.invalidate() }
  }

  public func detail(_ id: String) -> ServicePage<MySkillDetail> {
    if let held = details[id] { return held }
    let made = ServicePage(account: account, path: Self.path(id), unreadable: "Couldn’t load this skill.", decode: ServiceEnvelope<MySkillDetail>.decode)
    made.didChange = { [weak self] in Task { await self?.page.invalidate(unwatched: true) } }
    details[id] = made
    return made
  }

  public func dismissNotice() { deleted = nil; notice = nil }

  public func dismiss(_ shown: Deleted?, _ words: String?) {
    if deleted == shown { deleted = nil }
    if notice == words { notice = nil }
  }

  public func say(_ words: String) { deleted = nil; notice = words }

  public func save(_ form: SkillForm) async -> SkillSaved? {
    guard form.canSave else { return nil }
    switch form.kind {
    case .edit(let id): return await edit(id, form) ? .saved : nil
    case .bundle(let preview):
      if let target = value?.skill(named: form.name) { return await update(target, from: preview, form) }
      return await create(form, importId: preview.importId, metadata: nil, source: "imported")
    case .parsed(let parsed): return await create(form, importId: nil, metadata: parsed.metadataFields, source: "imported")
    case .new: return await create(form, importId: nil, metadata: nil, source: "created")
    case .waiting: return nil
    }
  }

  @discardableResult public func set(_ id: String, _ command: SkillCommand, form: SkillForm) async -> Bool {
    guard let detail = details[id], let skill = detail.value?.skill else { return false }
    let body = StateBody(expectedRevision: skill.revision, actionId: form.actionId("\(command.rawValue):\(skill.revision)"), action: command.rawValue)
    let done = await detail.change(Key.state, .service("\(Self.path(id))/state", body)) { _, now in
      command == .archive ? now.skill.isDeleted : now.skill.isActive == (command == .enable)
    }
    guard done else { return false }
    form.advance(from: skill.revision, to: detail.value?.skill.revision)
    if command == .archive, let now = detail.value?.skill {
      notice = nil
      deleted = Deleted(name: now.name, id: id, revision: now.revision, actionId: SkillForm.newActionId())
    }
    return true
  }

  @discardableResult public func choose(_ id: String, bots: [String: Bool?], all: Bool? = nil, form: SkillForm) async -> Bool {
    guard let detail = details[id], let skill = detail.value?.skill else { return false }
    let wanted = bots.mapValues { on in on.map { WireValue.bool($0) } ?? .null }
    let key = "scope:\(skill.revision):\(WireValue.object(wanted).printed()):\(all.map(String.init) ?? "-")"
    let body = ScopeBody(expectedRevision: skill.revision, actionId: form.actionId(key), all: all, bots: wanted)
    let done = await detail.change(Key.scope, .service("\(Self.path(id))/scope", body)) { _, now in
      (all == nil || now.skill.scope.all == all) && bots.allSatisfy { now.skill.scope.bots[$0.key] == $0.value }
    }
    if done { form.advance(from: skill.revision, to: detail.value?.skill.revision) }
    return done
  }

  public static func botKey(_ id: String) -> String { "bot:\(id)" }

  @discardableResult public func choose(_ skill: MySkill, forBot botId: String, on: Bool) async -> Bool {
    guard skill.isActive, skill.scope.includes(botId) != on else { return false }
    let wanted: WireValue = on == skill.scope.all ? .null : .bool(on)
    let key = "\(skill.id):\(skill.revision):\(botId):\(on)"
    let actionId = held.choices[key] ?? SkillForm.newActionId()
    held.choices[key] = actionId
    let body = ScopeBody(expectedRevision: skill.revision, actionId: actionId, all: nil, bots: [botId: wanted])
    let done = await page.change(Self.botKey(skill.id), .service("\(Self.path(skill.id))/scope", body), decode: { _ in true }, adopt: { _ in nil }) { _, now in
      now.skills.first { $0.id == skill.id }.map { $0.scope.includes(botId) == on } ?? false
    } != nil
    if done {
      held.choices[key] = nil
      if let detail = details[skill.id] { Task { await detail.invalidate(unwatched: true) } }
    }
    return done
  }

  @discardableResult public func restoreVersion(_ id: String, _ n: Int, form: SkillForm) async -> Bool {
    guard let detail = details[id], let before = detail.value else { return false }
    struct Body: Encodable { let expectedRevision: Int; let actionId: String; let restoreVersion: Int }
    let body = Body(expectedRevision: before.skill.revision, actionId: form.actionId("restore:\(before.skill.revision):\(n)"), restoreVersion: n)
    let done = await detail.change(Key.version(n), .service("\(Self.path(id))/update", body)) { before, now in
      now.skill.version == before.skill.version + 1 && now.audit.first?.action == "restore-version" && now.versions.first?.source == "restored"
    }
    if done { say("Restored version \(n)") }
    return done
  }

  @discardableResult public func restore(_ skill: MySkill) async -> Bool {
    await restore(skill.id, name: skill.name, revision: skill.revision, actionId: SkillForm.newActionId())
  }

  @discardableResult public func undoDelete() async -> Bool {
    guard let deleted else { return false }
    return await restore(deleted.id, name: deleted.name, revision: deleted.revision, actionId: deleted.actionId)
  }

  public func parse(_ files: [SkillFile]) async -> ServiceRead<ParsedSkill> {
    struct Body: Encodable { let files: [SkillFile] }
    return await read(.service("\(Self.root)/parse", Body(files: files)), unreadable: "Couldn’t read these skill files. Try again.", decode: ServiceEnvelope<ParsedSkill>.decode)
  }

  public func upload(_ zip: Data) async -> ServiceRead<SkillImport> {
    if let problem = SkillPicking.tooLarge(zip.count) { return .failed(problem) }
    let request = PreferenceRequest(path: "\(Self.root)/import", body: zip, timeout: 120, contentType: "application/zip")
    return await read(request, unreadable: "Couldn’t read this skill import. Try again.", decode: ServiceEnvelope<SkillImport>.decode)
  }

  private func read<Value: Sendable>(_ request: PreferenceRequest?, unreadable: String, decode: @escaping @Sendable (Data) -> Value?) async -> ServiceRead<Value> {
    guard account.isCurrent(), let request else { return .dropped }
    let reply = await request.changeReply(account.http, address: account.address, cookie: account.cookie, unreadable: unreadable, decode: decode)
    guard account.isCurrent() else { return .dropped }
    switch reply {
    case .value(let value): return .value(value)
    case .signedOut: account.onSignedOut(); return .dropped
    case .refused(let message), .lost(let message): return .failed(message)
    }
  }

  private func restore(_ id: String, name: String, revision: Int, actionId: String) async -> Bool {
    let body = StateBody(expectedRevision: revision, actionId: actionId, action: SkillCommand.restore.rawValue)
    let done = await page.change(Key.restore(id), .service("\(Self.path(id))/state", body), decode: { _ in true }, adopt: { _ in nil }) { _, now in
      now.skills.first { $0.id == id }.map { !$0.isDeleted } ?? false
    } != nil
    if done { say("\(name) restored") }
    return done
  }

  private func create(_ form: SkillForm, importId: String?, metadata: [String: WireValue]?, source: String) async -> SkillSaved? {
    let content = form.content
    let body = CreateBody(actionId: form.actionId("create:\(importId ?? "")\(content.identity)"), name: content.name, description: content.description, body: content.body,
                          files: importId == nil ? content.files : nil, source: source, importId: importId, metadata: metadata)
    let before = Set(value?.skills.map(\.id) ?? [])
    let result = await page.change(Key.create, .service(Self.root, body), decode: ServiceEnvelope<MySkillDetail>.decode, adopt: { _ in nil }) { _, now in
      Self.made(content, notIn: before, now) != nil
    }
    guard let result else { return nil }
    return (result.receipt?.skill.id ?? value.flatMap { Self.made(content, notIn: before, $0)?.id }).map(SkillSaved.made)
  }

  private func edit(_ id: String, _ form: SkillForm) async -> Bool {
    guard let detail = details[id] else { return false }
    let content = form.content
    let revision = form.revision
    let typed = form.typed
    let body = UpdateBody(expectedRevision: revision, actionId: form.actionId("edit:\(revision):\(content.identity)"), name: content.name, description: content.description,
                          body: content.body, files: content.files)
    let done = await detail.change(Key.save, .service("\(Self.path(id))/update", body)) { _, now in
      now.skill.revision > revision && content.matches(now)
    }
    if done {
      form.advance(from: revision, to: detail.value?.skill.revision)
      form.saved(typed)
      say("Skill saved")
    } else if let now = detail.value, detail.fresh, now.skill.revision != revision {
      form.markStale()
    }
    return done
  }

  private func update(_ target: MySkill, from preview: SkillImport, _ form: SkillForm) async -> SkillSaved? {
    let content = form.content
    let body = UpdateBody(expectedRevision: target.revision, actionId: form.actionId("import:\(target.revision):\(preview.importId):\(content.identity)"), name: content.name,
                          description: content.description, body: content.body, importId: preview.importId)
    let done = await page.change(Key.update(target.id), .service("\(Self.path(target.id))/update", body), decode: { _ in true }, adopt: { _ in nil }) { _, now in
      now.skills.first { $0.id == target.id }.map {
        $0.version == target.version + 1 && !$0.isDeleted && $0.description == content.savedDescription && $0.bundle.files == preview.files.count
      } ?? false
    } != nil
    guard done else { return nil }
    Task { await detail(target.id).refresh() }
    say(target.isDeleted ? "\(target.name) restored and updated" : "\(target.name) updated")
    return .updated(target.id)
  }

  private static func made(_ content: SkillContent, notIn before: Set<String>, _ now: MySkills) -> MySkill? {
    let slug = SkillLimits.slug(content.name)
    return now.skills.first { !before.contains($0.id) && $0.slug == slug && $0.name == content.name && $0.description == content.savedDescription && $0.version == 1 }
  }

  private static func path(_ id: String) -> String { "\(root)/\(PreferenceRequest.part(id))" }

  private struct StateBody: Encodable { let expectedRevision: Int; let actionId: String; let action: String }
  private struct ScopeBody: Encodable { let expectedRevision: Int; let actionId: String; let all: Bool?; let bots: [String: WireValue] }
  private struct CreateBody: Encodable {
    let actionId: String
    let name: String
    let description: String
    let body: String
    let files: [SkillFile]?
    let source: String
    let importId: String?
    let metadata: [String: WireValue]?
  }
  private struct UpdateBody: Encodable {
    let expectedRevision: Int
    let actionId: String
    let name: String
    let description: String
    let body: String
    var files: [SkillFile]?
    var importId: String?
  }
}
