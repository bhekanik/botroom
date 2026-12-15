import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct SkillsStoreTests {
  private let mine = "/api/v1/skills/mine"
  private let fixtures = ServiceFixtures.self

  private func summary(_ id: String = "s1", name: String = "Release notes", state: String = "active", revision: Int = 3, version: Int = 2, scope: String = #"{"all":true,"bots":{}}"#, description: String = "Use for notes.") -> String {
    let slug = SkillLimits.slug(name)
    return #""id":"\#(id)","slug":"\#(slug)","modelId":"user:\#(slug)","name":"\#(name)","description":"\#(description)","state":"\#(state)","revision":\#(revision),"version":\#(version),"scope":\#(scope),"updated":1,"created":1,"bytes":10,"files":[{"path":"references/a.md","bytes":3,"inert":false}],"bundle":{"files":1,"bytes":5,"kinds":{"script":1}}"#
  }

  private func list(_ rows: String...) -> HTTPResult { SettingsServer.ok(#"{"limits":{},"skills":[\#(rows.map { "{\($0)}" }.joined(separator: ","))]}"#) }

  private func detail(_ row: String, body: String = "Step one.", audit: String = "create", source: String = "created") -> HTTPResult {
    SettingsServer.ok(#"""
    {\#(row),"body":"\#(body)","sha256":"x","source":"\#(source)","fileText":[{"path":"references/a.md","text":"abc"}],"bundleFiles":[{"path":"scripts/run.sh","kind":"script","bytes":5}],
     "metadata":{"license":"MIT","tags":["a","b"]},"versions":[{"n":2,"name":"Release notes","source":"\#(source)","sha256":"x","bytes":10,"created":1000}],
     "audit":[{"id":9,"action":"\#(audit)","revision":3,"detail":{},"created":1000}]}
    """#)
  }

  private func builtIn(_ on: Bool = true, revision: Int = 4, version: String = "1.0.0", body: String = "Be brief.", audit: String = "") -> HTTPResult {
    SettingsServer.ok(#"""
    {"scope":"global","revision":\#(revision),"globalRevision":\#(revision),"skills":[{"id":"brief","name":"Brief","description":"Short.","enabled":\#(on),"version":"\#(version)","inherited":true,
      "global":{"enabled":true,"version":"1.0.0"},"detail":{"id":"brief","version":"\#(version)","body":"\#(body)","sha256":"x","origin":"bundled","sources":[],"adaptation":""},
      "versions":[{"version":"1.0.0","origin":"bundled","sha256":"x"}]}],"audit":[\#(audit)],"runs":[],"appGuide":{"tools":[],"settings":{},"controls":"c","limitations":{}}}
    """#)
  }

  private func audit(_ id: Int, _ revision: Int, before: String, after: String) -> String {
    let quoted = { (text: String) in text.replacing("\"", with: "\\\"") }
    return #"{"id":\#(id),"scope":"global","revision":\#(revision),"beforeValue":"\#(quoted(before))","afterValue":"\#(quoted(after))","created":1}"#
  }

  private func store(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = [], page: String? = nil, signedOut: @escaping @MainActor () -> Void = {}) -> (MySkillsStore, SettingsServer) {
    let server = SettingsServer(page: page ?? mine, pages: pages, posts: posts)
    return (MySkillsStore(fixtures.account(server, signedOut: signedOut)), server)
  }

  @Test func theListUsesTheWebsWords() async throws {
    let (store, _) = store([list(summary(), summary("s2", name: "Old one", state: "archived"), summary("s3", name: "Some", scope: #"{"all":false,"bots":{"a":true,"b":false}}"#),
                                 summary("s4", name: "Not all", scope: #"{"all":true,"bots":{"a":false}}"#), summary("s5", name: "Off", state: "disabled"))])
    await store.page.refresh()
    let value = try #require(store.value)
    #expect(value.live.map { $0.summary(botCount: 3) } == ["On for every bot · v2 · 2 files", "On for 1 of 3 bots · v2 · 2 files", "On, except some bots · v2 · 2 files", "Off · v2 · 2 files"])
    #expect(value.deleted.map(\.name) == ["Old one"])
    #expect(value.skill(named: "  Rélease   Notes!")?.id == "s1")
  }

  @Test func aLostCreateIsReadBackAndNeverSentTwice() async throws {
    let (store, server) = store([list(), list(summary("new", version: 1, description: "Someone else’s."))], [.lost])
    await store.page.refresh()
    let form = SkillForm()
    form.name = " Release notes "; form.description = "Use for\nnotes."; form.body = "Step one."
    #expect(await store.save(form) == nil)
    #expect(store.page.error(for: MySkillsStore.Key.create) != nil)
    let sent = try await server.body(0)
    #expect(sent.contains(#""description":"Use for\nnotes.""#) && sent.contains(#""name":"Release notes""#) && sent.contains(#""source":"created""#) && !sent.contains("importId"))
    #expect(await server.sent.count == 1)
  }

  @Test func aLostCreateThatLandedOpensTheNewSkill() async throws {
    let (store, server) = store([list(), list(summary("new", version: 1, description: "Use for notes."))], [.lost])
    await store.page.refresh()
    let form = SkillForm()
    form.name = "Release notes"; form.description = "Use for\n notes."; form.body = "Step one."
    #expect(await store.save(form) == .made("new"))
    #expect(await server.sent.count == 1)
  }

  @Test func aRepeatedPressKeepsItsActionIdAndAChangedOneGetsANewOne() {
    let form = SkillForm()
    let first = form.actionId("a")
    #expect(form.actionId("a") == first && form.actionId("b") != first)
    #expect(first.range(of: "^[A-Za-z0-9_-]{8,80}$", options: .regularExpression) != nil)
  }

  @Test func aStaleEditIsRefusedAndKeepsTheTypedText() async throws {
    let (store, server) = store([detail(summary()), detail(summary(revision: 7), body: "Theirs.")], [.reply(SettingsServer.refusal("This skill changed; reload before saving.", status: 409))], page: "\(mine)/s1")
    let page = store.detail("s1")
    await page.refresh()
    let form = SkillForm(try #require(page.value))
    form.body = "Mine."
    #expect(await store.save(form) == nil)
    #expect(form.isStale && form.body == "Mine." && !form.canSave)
    #expect(try await server.body(0).contains(#""expectedRevision":3"#))
    form.reload(try #require(page.value))
    #expect(!form.isStale && form.body == "Theirs.")
  }

  @Test func aSavedEditCarriesTheNewRevision() async throws {
    let (store, server) = store([detail(summary())], [.reply(detail(summary(revision: 4, version: 3), body: "Mine.", source: "edited")), .reply(detail(summary(revision: 5, version: 4), body: "Mine again."))], page: "\(mine)/s1")
    let page = store.detail("s1")
    await page.refresh()
    let form = SkillForm(try #require(page.value))
    form.body = "Mine."
    #expect(await store.save(form) == .saved && !form.isChanged && store.notice == "Skill saved")
    form.body = "Mine again."
    #expect(await store.save(form) == .saved)
    #expect(try await server.body(1).contains(#""expectedRevision":4"#))
  }

  @Test func anEditElsewhereDoesNotDropTypedText() async throws {
    let (store, _) = store([detail(summary()), detail(summary(revision: 7), body: "Theirs.")], page: "\(mine)/s1")
    let page = store.detail("s1")
    await page.refresh()
    let typed = SkillForm(try #require(page.value)), untouched = SkillForm(try #require(page.value))
    typed.body = "Mine."
    await page.refresh()
    typed.follow(try #require(page.value)); untouched.follow(try #require(page.value))
    #expect(typed.isStale && typed.body == "Mine." && !untouched.isStale && untouched.body == "Theirs.")
  }

  @Test func botsAreChosenAgainstEveryBot() async throws {
    let (store, server) = store([detail(summary()), detail(summary(revision: 4, scope: #"{"all":true,"bots":{"pa":false}}"#))], [.lost, .reply(detail(summary(revision: 5)))], page: "\(mine)/s1")
    let page = store.detail("s1")
    await page.refresh()
    let form = SkillForm(try #require(page.value))
    #expect(await store.choose("s1", bots: ["pa": false], form: form))
    #expect(await store.choose("s1", bots: ["pa": nil], form: form))
    let first = try await server.body(0), second = try await server.body(1)
    #expect(first.contains(#""bots":{"pa":false}"#) && first.contains(#""expectedRevision":3"#))
    #expect(second.contains(#""bots":{"pa":null}"#) && second.contains(#""expectedRevision":4"#))
    #expect(form.revision == 5 && !form.isStale)
  }

  @Test func aDeleteOffersUndoWithTheRevisionItLeft() async throws {
    let (store, server) = store([detail(summary())], [.reply(detail(summary(state: "archived", revision: 4)))], page: "\(mine)/s1")
    let page = store.detail("s1")
    await page.refresh()
    #expect(await store.set("s1", .archive, form: SkillForm(try #require(page.value))))
    #expect(store.deleted?.words == "Release notes deleted" && store.deleted?.revision == 4)
    #expect(try await server.body(0).contains(#""action":"archive""#))
  }

  @Test func anImportIntoAnExistingSkillUpdatesIt() async throws {
    let preview = SettingsServer.ok(#"{"importId":"imp-1","name":"Release notes","description":"Use for notes.","body":"Imported.","metadata":{},"skipped":[{"path":"x","reason":"Too big."}],"warnings":["Scripts are stored."],"files":[{"path":"scripts/run.sh","kind":"script","bytes":5,"text":true}]}"#)
    let (store, server) = store([list(summary(state: "archived")), list(summary(revision: 4, version: 3))], [.reply(preview), .lost])
    await store.page.refresh()
    let form = SkillForm(importing: true)
    guard case .value(let read) = await store.upload(Data("zip".utf8)) else { Issue.record("No import."); return }
    form.take(read, skipped: [])
    #expect(form.warnings == ["Scripts are stored."] && form.skipped.count == 1 && form.bundle != nil && form.notImported == nil)
    #expect(await store.save(form) == .updated("s1"))
    #expect(store.notice == "Release notes restored and updated")
    #expect(await server.sent[0].value(forHTTPHeaderField: "Content-Type") == "application/zip")
    let sent = try await server.body(1)
    #expect(sent.contains(#""importId":"imp-1""#) && sent.contains(#""expectedRevision":3"#) && !sent.contains("files"))
  }

  @Test func limitsHoldASaveBack() {
    let form = SkillForm()
    form.name = "A"; form.description = "B"; form.body = String(repeating: "é", count: SkillLimits.body / 2 + 1)
    #expect(form.bodyTooLong && !form.canSave)
    form.body = "C"; form.description = String(repeating: "x", count: SkillLimits.description + 1)
    #expect(form.descriptionTooLong && !form.canSave)
    form.description = "B"
    form.add(PickedSkillFiles(files: (0..<9).map { SkillFile(path: "f\($0).md", text: "x") } + [SkillFile(path: "SKILL.md", text: "x")]))
    #expect(form.files.isEmpty && form.problem == "A skill keeps at most 8 support files." && form.canSave)
    form.add(PickedSkillFiles(files: [SkillFile(path: "f.md", text: "x")]))
    #expect(form.files.map(\.path) == ["f.md"] && form.problem == nil)
    #expect(SkillFile(path: "scripts/go", text: "ab").help == "2 bytes · stored as text, never run")
  }

  @Test func aFolderIsZippedWithoutHiddenFilesOrLinks() throws {
    let root = FileManager.default.temporaryDirectory.appending(path: "skill-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root.appending(path: "references"), withIntermediateDirectories: true)
    try Data("---\nname: a\n---".utf8).write(to: root.appending(path: "SKILL.md"))
    try Data("notes".utf8).write(to: root.appending(path: "references/a.md"))
    try Data("secret".utf8).write(to: root.appending(path: ".env"))
    try FileManager.default.createSymbolicLink(at: root.appending(path: "link.md"), withDestinationURL: URL(filePath: "/etc/hosts"))
    guard case .value(let picked) = SkillPicking.folder(root) else { Issue.record("No zip."); return }
    let names = String(decoding: picked.zip, as: UTF8.self)
    #expect(picked.zip.prefix(2) == Data("PK".utf8) && names.contains("\(root.lastPathComponent)/SKILL.md") && names.contains("\(root.lastPathComponent)/references/a.md") && !names.contains(".env") && !names.contains("link.md"))
    #expect(picked.skipped.isEmpty)
  }

  @Test func builtInSkillsChangeWithBothRevisions() async throws {
    let server = SettingsServer(page: "/api/v1/skills", pages: [builtIn(), builtIn(false, revision: 5)], posts: [.lost])
    let store = BuiltInSkillsStore(fixtures.account(server))
    await store.page.refresh()
    #expect(store.value?.skill("brief")?.status == "On · 1.0.0" && store.value?.skill("brief")?.guidance == "Be brief.")
    #expect(await store.change("brief", .enabled(false)))
    #expect(try await server.body(0) == #"{"enabled":false,"expectedGlobalRevision":4,"expectedRevision":4,"id":"brief"}"#)
    #expect(await server.sent.count == 1)
  }

  @Test func aBotsSkillsReadWithItsConversationAndChangeOnlyThatBot() async throws {
    let server = SettingsServer(page: "/api/v1/skills", pages: [builtIn(), builtIn(), builtIn(false, revision: 5)], posts: [.reply(SettingsServer.ok("{}"))])
    var chat: String?
    let store = BuiltInSkillsStore(fixtures.account(server), botId: "b 1", chatId: { chat })
    await store.page.refresh()
    chat = "c/2"
    await store.page.refresh()
    let reads = await server.requests.filter { $0.httpMethod != "POST" }.compactMap { $0.url?.query(percentEncoded: true) }
    #expect(reads == ["bot=b%201", "bot=b%201&chat=c%2F2"])
    #expect(store.value?.skill("brief")?.place == "Inherited · 1.0.0" && store.value?.skill("brief")?.global == .init(enabled: true, version: "1.0.0"))
    #expect(await store.change("brief", .enabled(false)))
    #expect(try await server.body(0) == #"{"botId":"b 1","enabled":false,"expectedGlobalRevision":4,"expectedRevision":4,"id":"brief"}"#)
  }

  @Test func yourSkillForOneBotSendsOnlyThatBotAndALostChangeAsksAgainWithTheSameAction() async throws {
    let all = list(summary(scope: #"{"all":true,"bots":{}}"#))
    let (store, server) = store([all, all, all, list(summary(revision: 4, scope: #"{"all":true,"bots":{"b":false}}"#))], [.lost, .lost])
    await store.page.refresh()
    let skill = try #require(store.value?.skills.first)
    #expect(await !store.choose(skill, forBot: "b", on: false))
    #expect(store.page.error(for: MySkillsStore.botKey(skill.id)) != nil)
    await store.page.refresh()
    #expect(await store.choose(try #require(store.value?.skills.first), forBot: "b", on: false))
    let first = try await server.body(0), second = try await server.body(1)
    #expect(first.contains(#""bots":{"b":false}"#) && first.contains(#""expectedRevision":3"#) && !first.contains(#""all""#))
    let action = { (body: String) in body.firstMatch(of: #/"actionId":"([^"]+)"/#).map { String($0.1) } }
    #expect(action(first) != nil && action(first) == action(second))
    #expect(store.value?.skills.first?.scope.includes("b") == false)
  }

  @Test func turningYourSkillBackOnForABotClearsItsException() async throws {
    let (store, server) = store([list(summary(scope: #"{"all":true,"bots":{"b":false}}"#)), list(summary(revision: 4, scope: #"{"all":true,"bots":{}}"#))], [.reply(SettingsServer.ok("{}"))])
    await store.page.refresh()
    #expect(await store.choose(try #require(store.value?.skills.first), forBot: "b", on: true))
    #expect(try await server.body(0).contains(#""bots":{"b":null}"#))
  }

  @Test func aLostResetOrRevertCountsOnlyWhenTheServerShowsIt() async throws {
    let edited = audit(7, 4, before: "{}", after: #"{"brief":{"enabled":false}}"#)
    let reset = audit(8, 5, before: #"{"brief":{"enabled":false}}"#, after: "{}")
    let server = SettingsServer(page: "/api/v1/skills", pages: [builtIn(audit: edited), builtIn(revision: 5, audit: "\(reset),\(edited)"), builtIn(revision: 5, audit: "\(reset),\(edited)"), builtIn(revision: 9, audit: edited)], posts: [.lost, .lost])
    let store = BuiltInSkillsStore(fixtures.account(server))
    await store.page.refresh()
    #expect(await store.change("brief", .reset))
    #expect(await !store.revertLatest())
    #expect(try await server.body(1).contains(#""revert":8"#))
    #expect(store.page.error(for: BuiltInSkillsStore.key("brief")) != nil)
  }

  @Test func endingTheSessionStopsEverySkillPage() async {
    var out = false
    let (store, server) = store([list(summary())], [.reply(SettingsServer.unauthorized)]) { out = true }
    await store.page.refresh()
    let form = SkillForm()
    form.name = "A"; form.description = "B"; form.body = "C"
    #expect(await store.save(form) == nil && out)
    store.suspend()
    let before = await server.requests.count
    await store.detail("s1").refresh()
    _ = await store.save(form)
    #expect(await server.requests.count == before + 1)
  }

  @Test func builtInSkillExposesOwnerOverrideTextAndRevertSetsNotice() async throws {
    let edited = audit(7, 4, before: "{}", after: #"{"brief":{"text":"Custom text"}}"#)
    let reverted = audit(8, 5, before: #"{"brief":{"text":"Custom text"}}"#, after: "{}")
    let imported = SettingsServer.ok(#"""
    {"scope":"global","revision":4,"globalRevision":4,"skills":[{"id":"brief","name":"Brief","description":"Short.","enabled":true,"version":"1.0.0","inherited":false,
      "global":{"enabled":true,"version":"1.0.0"},"detail":{"id":"brief","version":"1.0.0","body":"Custom text","sha256":"x","origin":"owner-imported","sources":[],"adaptation":""},
      "versions":[{"version":"1.0.0","origin":"bundled","sha256":"x"}]}],"audit":[\#(edited)],"runs":[],"appGuide":{"tools":[],"settings":{},"controls":"c","limitations":{}}}
    """#)
    let server = SettingsServer(page: "/api/v1/skills", pages: [imported, builtIn(revision: 5, audit: "\(reverted),\(edited)")], posts: [.reply(SettingsServer.ok("{}"))])
    let store = BuiltInSkillsStore(fixtures.account(server))
    await store.page.refresh()
    #expect(store.value?.skill("brief")?.overrideText == "Custom text")
    #expect(await store.revertLatest())
    #expect(store.notice == "Reverted the latest skill change")
    #expect(store.value?.skill("brief")?.overrideText == "")
    store.dismissNotice()
    #expect(store.notice == nil)
  }
}
