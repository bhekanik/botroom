import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["BOTROOM_REAL_CHANGES_ORIGIN"] != nil))
struct RealServerChangesTests {
  private func until(_ what: String, _ met: () async -> Bool) async throws {
    for _ in 0..<120 {
      if await met() { return }
      try await Task.sleep(for: .milliseconds(250))
    }
    Issue.record("Never happened: \(what)")
  }

  @Test func theConversationsChangesReachTheServer() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_CHANGES_ORIGIN"]), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: { Issue.record("Signed out.") })
    defer { room.endSession() }
    await room.read()
    let bot = try #require(room.bots.first)
    let chatId = try #require(await room.openChat(forBot: bot.id))
    let conversation = try #require(room.conversation(forBot: bot.id))
    await conversation.open()
    let composer = room.composer(forBot: bot.id)
    func say(_ words: String, until text: String) async throws {
      await composer.ask(words, working: false)?.value
      try await until("the reply to \(words)") {
        await conversation.open()
        return conversation.window?.messages.contains { $0.text.contains(text) } == true
      }
    }

    try await say("I'm vegetarian", until: "meat-free")
    let cards = room.cards(chatId: chatId)
    func saved() -> SavedAboutYou? {
      cards.records.slots(calls: conversation.window?.preferenceCalls ?? [], notBefore: nil).compactMap { slot in
        if case .aboutYou(let entry)? = cards.records.record(slot.id) { entry } else { nil }
      }.last
    }
    await cards.refresh()
    let remembered = try #require(saved())
    #expect(remembered.text == "Vegetarian" && !remembered.removed)
    await cards.records.act(on: .aboutYou(remembered))
    #expect(saved()?.removed == true && cards.records.problems.isEmpty)
    await cards.records.act(on: .aboutYou(try #require(saved())))
    #expect(saved()?.removed == false && cards.records.problems.isEmpty)

    let timezone = room.timezonePreference
    await timezone.refresh()
    let before = timezone.value
    await timezone.set(before == "Asia/Tokyo" ? "Asia/Seoul" : "Asia/Tokyo")
    #expect(timezone.lastChange != nil && timezone.error == nil)
    await timezone.undo()
    #expect(timezone.value == before && timezone.undoProblem == nil)

    await room.voicePreferences.refresh()
    let on = try #require(room.voicePreferences.value).autoRead
    await room.voicePreferences.set(.autoRead(!on))
    #expect(room.voicePreferences.value?.autoRead == !on && room.voicePreferences.error == nil)
    await room.voicePreferences.set(.autoRead(on))

    try await say("Show me my week as a chart", until: "Thursday was your best day")
    let card = try #require(conversation.window?.messages.last { $0.output?.kind == .html })
    let call = try #require(card.output).callId
    guard case .value(let source) = await room.botProfiles.outputs.cardSource(chatId: chatId, entryId: card.entryId, callId: call) else { Issue.record("No source."); return }
    #expect(source.title == "Steps this week" && !source.html.isEmpty)
    #expect(await room.replySaves(botId: bot.id, chatId: chatId).saveToLibrary(card, card: source) == .saved(source.fileName))
    let library = room.botProfiles.library(forBot: bot.id)
    await library.refresh()
    #expect(library.items?.contains { $0.name == source.fileName } == true)
    #expect(await library.makePage(chatId: chatId, callId: call) == .done)
    #expect(library.page(fromCall: call)?.title == "Steps this week")

    await composer.attachments.add([PickedFile(name: "lease.txt", data: Data("The lease starts in May.".utf8), origin: .file)])
    let files = try #require(room.conversationFiles(forBot: bot.id))
    try await until("the uploaded file") {
      await files.refresh()
      return files.files?.contains { $0.name == "lease.txt" } == true
    }
    let file = try #require(files.files?.first { $0.name == "lease.txt" })
    guard case .value(let opened) = await files.download(file) else { Issue.record("No download."); return }
    #expect(opened.data == Data("The lease starts in May.".utf8))
    #expect(await files.delete(file) == .done)
    #expect(files.files?.first { $0.id == file.id }?.isLive != true)

    room.search.open()
    try await until("the search directory") { room.search.directory != nil }
    #expect(!room.search.askable(room.bots).isEmpty)
  }

  @Test func theSettingsChangesReachTheServer() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_CHANGES_ORIGIN"]), allowLoopbackHTTP: true)
    let person = Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")
    let room = RoomStore(profile: ConnectionProfile(address: address, account: person), cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory,
                         onSignedOut: { Issue.record("Signed out.") })
    defer { room.endSession() }
    await room.read()
    let services = room.services
    let bot = try #require(room.bots.first)

    let built = services.builtInSkills
    await built.page.refresh()
    let skill = try #require(built.value?.skills.first)
    #expect(await built.change(skill.id, .enabled(!skill.enabled)), "\(built.page.problem?.message ?? "")")
    #expect(built.value?.skill(skill.id)?.enabled == !skill.enabled)
    #expect(await built.revertLatest() && built.value?.skill(skill.id)?.enabled == skill.enabled)
    #expect(await built.change(skill.id, .text("Use short words.")) && built.value?.skill(skill.id)?.guidance == "Use short words.")
    #expect(await built.change(skill.id, .version(skill.version)) && built.value?.skill(skill.id)?.version == skill.version)
    #expect(await built.change(skill.id, .reset), "\(built.page.problem?.message ?? "")")

    let mine = services.mySkills
    await mine.page.refresh()
    let named = "Release notes \(UUID().uuidString.prefix(6))"
    let form = SkillForm()
    form.name = named; form.description = "Use for notes."; form.body = "Step one."
    form.add(PickedSkillFiles(files: [SkillFile(path: "references-a.md", text: "abc")]))
    guard case .made(let id) = await mine.save(form) else { Issue.record("Not made: \(mine.page.problem?.message ?? "")"); return }
    let detail = mine.detail(id)
    await detail.refresh()
    let saved = try #require(detail.value)
    #expect(saved.files.count == 1 && saved.skill.scope.all && saved.versions.count == 1)
    let edit = SkillForm(saved)
    edit.body = "Step two.\r\nStep three."
    #expect(await mine.save(edit) == .saved, "\(detail.problem?.message ?? "")")
    #expect(await mine.choose(id, bots: [bot.id: false], form: edit) && detail.value?.skill.scope.includes(bot.id) == false, "\(detail.problem?.message ?? "")")
    #expect(await mine.choose(id, bots: [bot.id: nil], form: edit) && detail.value?.skill.scope.includes(bot.id) == true)
    #expect(await mine.choose(id, bots: [:], all: false, form: edit) && detail.value?.skill.scope.all == false)
    #expect(await mine.set(id, .disable, form: edit) && detail.value?.skill.isActive == false)
    #expect(await mine.set(id, .enable, form: edit) && !edit.isStale)
    #expect(await mine.restoreVersion(id, 1, form: edit) && detail.value?.body == "Step one." && detail.value?.versions.first?.source == "restored", "\(detail.problem?.message ?? "")")
    edit.reload(try #require(detail.value))

    let other = SkillForm(try #require(detail.value))
    other.description = "Theirs."
    edit.description = "Mine."
    #expect(await mine.save(other) == .saved)
    edit.follow(try #require(detail.value))
    #expect(edit.isStale && edit.description == "Mine.")

    guard case .value(let parsed) = await mine.parse(SkillPicking.pasted("---\nname: Pasted \(named)\ndescription: Use when pasted.\nlicense: MIT\n---\n\nDo it.")) else { Issue.record("Not parsed."); return }
    let pasted = SkillForm(importing: true)
    pasted.take(parsed, skipped: [])
    #expect(pasted.metadata.contains { $0.key == "license" && $0.value == "MIT" })
    try await until("the list of skills") { mine.page.canChange }
    guard case .made = await mine.save(pasted) else { Issue.record("Not imported: \(mine.page.problem?.message ?? "")"); return }

    let folder = directory.appending(path: "folder-skill")
    try FileManager.default.createDirectory(at: folder.appending(path: "scripts"), withIntermediateDirectories: true)
    try Data("---\nname: \(named)\ndescription: Use from a folder.\n---\n\nFrom a folder.".utf8).write(to: folder.appending(path: "SKILL.md"))
    try Data("echo hi".utf8).write(to: folder.appending(path: "scripts/run.sh"))
    guard case .value(let zip) = SkillPicking.folder(folder) else { Issue.record("Not zipped."); return }
    let uploaded = await mine.upload(zip.zip)
    guard case .value(let preview) = uploaded else { Issue.record("Not uploaded: \(uploaded)"); return }
    let update = SkillForm(importing: true)
    update.take(preview, skipped: zip.skipped)
    #expect(await mine.save(update) == .updated(id), "\(mine.page.problem?.message ?? "")")
    await detail.refresh()
    #expect(detail.value?.bundleFiles.map(\.path) == ["scripts/run.sh"] && detail.value?.body.contains("From a folder.") == true)
    #expect(await mine.set(id, .archive, form: SkillForm(try #require(detail.value))) && mine.deleted != nil)
    await mine.page.refresh()
    #expect(await mine.undoDelete() && mine.value?.skills.first { $0.id == id }?.isDeleted == false, "\(mine.page.problem?.message ?? "")")

    let apps = services.apps
    await apps.page.refresh()
    let google = try #require(apps.value?.apps.first { $0.isGoogle }), github = try #require(apps.value?.apps.first { !$0.isGoogle && $0.canConnect })
    #expect(await apps.connect(google, services: [.gmail, .calendar])?.scheme == "https", "\(apps.page.problem?.message ?? "")")
    #expect(apps.value?.isWaiting == true)
    await apps.check()
    let account = try #require(apps.value?.apps.first { $0.isGoogle }?.connections.first { $0.isReady }, "\(apps.notice ?? "")")
    #expect(account.isDescribed && account.accessWords?.hasPrefix("Access: ") == true)
    #expect(await apps.reconnect(account, in: google, services: [.gmail]) != nil)
    await apps.cancel(try #require(apps.value?.connection(account.id)))
    #expect(apps.value?.connection(account.id)?.isSigningIn == false, "\(apps.page.problem?.message ?? "")")
    #expect(await apps.connect(github) != nil)
    await apps.cancel(try #require(apps.value?.apps.first { $0.id == "github" }?.connections.first { $0.isPending }))
    await apps.remove(try #require(apps.value?.connection(account.id)))
    #expect(apps.value?.connection(account.id) == nil && apps.notice == AppConnectionsStore.removed)

    let computers = services.computers
    await computers.page.refresh()
    let tooled = try #require(computers.value?.machines.first { !$0.revoked && !$0.online && !$0.tools.isEmpty })
    let tool = try #require(tooled.tools.first)
    #expect(await computers.setTool(tooled, tool.id, !tool.on), "\(computers.page.problem?.message ?? "")")
    #expect(computers.value?.machine(tooled.id)?.tools.first?.on == !tool.on && computers.toolNotice != nil)
    #expect(await computers.undoTool() && computers.value?.machine(tooled.id)?.tools.first?.on == tool.on, "\(computers.page.problem?.message ?? "")")
    let level: ComputerAccessLevel = tooled.access == .ask ? .off : .ask
    #expect(await computers.setAccess(try #require(computers.value?.machine(tooled.id)), level) && computers.value?.machine(tooled.id)?.access == level)

    var plan = ComputerPlan()
    plan.folders = "projects"; plan.agents = [.codex]; plan.allBots = false; plan.chosen = [bot.id]
    let enrollment = computers.enrollment(plan, bots: room.bots.map(\.id))
    await enrollment.make()
    let code = try #require(enrollment.code, "\(enrollment.problem ?? "")")
    await enrollment.poll()
    #expect(!enrollment.installerStarted && enrollment.workerId == nil)
    func worker(_ path: String, _ body: [String: Any]) async throws -> Int {
      var request = URLRequest(url: address.url(path))
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
      return (try await URLSession.shared.data(for: request).1 as? HTTPURLResponse)?.statusCode ?? 0
    }
    #expect(try await worker("/api/worker/enroll/progress", ["code": code, "step": ["id": "code", "status": "done"]]) == 200)
    #expect(try await worker("/api/worker/enroll/progress", ["code": code, "step": ["id": "helper", "status": "running", "detail": "Copying"]]) == 200)
    await enrollment.poll()
    #expect(enrollment.steps(online: false).map(\.state) == [.done, .running, .pending, .pending, .pending])
    #expect(try await worker("/api/worker/enroll", ["code": code, "name": "Test machine"]) == 201)
    await enrollment.poll()
    let workerId = try #require(enrollment.workerId)
    await computers.page.refresh()
    let machine = try #require(computers.value?.machine(workerId))
    #expect(machine.title == "Test machine" && machine.access == .ask && machine.botsLine(computers.value?.botNames ?? [:]) == bot.name)
    guard case .failed(let offline) = await computers.checkBoundary(machine) else { Issue.record("Checked an offline computer."); return }
    #expect(offline == "This computer is offline, so its boundary cannot be checked now.")
    #expect(await computers.revoke(machine) && computers.value?.machine(workerId)?.revoked == true, "\(computers.page.problem?.message ?? "")")

    let doctor = services.doctor
    let failing = try #require(room.bots.first { $0.name == "Researcher" })
    let chatId = try #require(await room.openChat(forBot: failing.id))
    await room.conversation(forBot: failing.id)?.open()
    await room.composer(forBot: failing.id).ask("Plan week", working: false)?.value
    try await until("a failed reply") {
      await services.activity.refresh()
      return services.activity.value?.activity.contains { $0.words == "A reply from Researcher failed: the model returned an error" } == true
    }
    await doctor.page(.all).refresh()
    let run = Task { await doctor.runNow(filter: .all) }
    try await until("the run") { doctor.running || doctor.ranNow != nil }
    try await until("a case") {
      await doctor.page(.all).refresh()
      return !doctor.cases(.all).isEmpty
    }
    #expect(await doctor.turn(false, filter: .all) && doctor.page(.all).value?.enabled == false, "\(doctor.page(.all).problem?.message ?? "")")
    #expect(await doctor.turn(true, filter: .all) && doctor.page(.all).value?.audit.first?.words == "You turned the doctor on")
    let nightly = try #require(doctor.page(.all).value?.nightly)
    #expect(await doctor.setNightly("05:45", from: nightly, filter: .all) && doctor.page(.all).value?.nightly?.time == "05:45", "\(doctor.page(.all).problem?.message ?? "")")
    #expect(await !doctor.setNightly("06:45", from: nightly, filter: .all) && doctor.page(.all).error(for: DoctorStore.Key.nightly) != nil)
    if let item = doctor.cases(.all).first {
      #expect(item.chat?.id == chatId)
      await doctor.detail(item.id).refresh()
      #expect(doctor.detail(item.id).value?.events.isEmpty == false, "\(doctor.detail(item.id).problem?.message ?? "")")
    } else {
      Issue.record("The doctor has no case.")
    }

    #expect(await run.value && doctor.ranNow?.hasPrefix("Run now: checked ") == true, "\(doctor.runProblem ?? "")")

    let failed = try #require(await room.readConversationContext(botId: failing.id))
    let line = try #require(failed.doctor, "The owner's failed chat carries its doctor case.")
    #expect(line.line(zone: room.timeZone?.identifier) != nil, "\(line)")
    #expect(line.skippable, "\(line)")
    await room.skipDoctorRetry(botId: failing.id)
    #expect(doctor.skips[chatId] == nil, "\(doctor.skips[chatId]?.problem ?? "")")
    #expect(room.conversationContext(forBot: failing.id)?.doctor == nil, "A skipped case has no line, as on the web.")

    #expect(await room.startDream(botId: bot.id) == nil)
    let before = room.dreamAllRun?.id
    #expect(await room.startDreamAll() == nil)
    let dreaming = try #require(room.dreamAllRun)
    #expect(dreaming.id != before, "The run the server started is the one the app reads.")
    if dreaming.active { #expect(await room.stopDreamAll(runId: dreaming.id) == nil) }

    await room.refreshHouseholdKeys()
    let shared = try #require(room.householdKeys.first { $0.id == "chatgpt" }, "\(room.householdKeys)")
    await room.shareWithHousehold(shared, enabled: !shared.shared)
    await room.shareWithHousehold(shared, enabled: shared.shared)
    #expect(services.household.problems.isEmpty && services.household.pending.isEmpty, "\(services.household.problems)")

    let tokens = services.tokens
    await tokens.page.refresh()
    #expect(await !tokens.signedInRecently())
    let session = FreshSession(), entry = SecretEntry()
    var token = NewAccessToken()
    token.name = "My script"; token.allBots = false; token.chosen = [bot.id]
    guard case .signInAgain = await tokens.make(token, bots: room.bots.map(\.id), session: session) else { Issue.record("An old sign-in made a token."); return }
    entry["password"] = "wrong password"
    #expect(await tokens.signIn(person, entry: entry, session: session) == "Invalid email or password" && entry.isEmpty)
    entry["password"] = "correct horse battery"
    #expect(await tokens.signIn(person, entry: entry, session: session) == nil)
    guard case .made(let made) = await tokens.make(token, bots: room.bots.map(\.id), session: session) else { Issue.record("No token: \(tokens.page.problem?.message ?? "")"); return }
    #expect(made.reveal().hasPrefix("brt_"))
    await tokens.end(session)
    let listed = try #require(tokens.page.value?.first)
    #expect(listed.line([bot.id: bot.name]).hasPrefix("Read and chat · \(bot.name) · Never used · Expires "))
    #expect(await tokens.revoke(listed) && tokens.page.value?.isEmpty == true, "\(tokens.page.problem?.message ?? "")")
  }

  @Test func setupQuestionsReachTheServer() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_CHANGES_ORIGIN"]), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: { Issue.record("Signed out.") })
    defer { room.endSession() }
    await room.read()
    let newBot = room.botProfiles.newBot
    await newBot.open()
    let face = FaceRecord(body: "blob", color: "green", eyes: "pill", eyeScale: 1)
    guard case .created(let botId) = await newBot.create(name: "Setup \(UUID().uuidString.prefix(6))", instructions: "", face: face) else {
      Issue.record("No bot: \(newBot.problem ?? "")"); return
    }
    #expect(await room.arrive(botId))
    let chatId = try #require(room.chatIds[botId])
    let cards = room.cards(chatId: chatId)
    await cards.refresh()
    let offered = try #require(cards.setup)
    guard case .setup(let optional) = offered.content else { Issue.record("Expected optional setup"); return }
    #expect(optional.isAvailable && !offered.isPending && optional.step == 0 && optional.answers.isEmpty)
    #expect(cards.slots(bot: "", zone: .gmt, notBefore: nil, personWrote: false).isEmpty)
    try #require(await cards.resumeSetup())
    let first = try #require(cards.setup)
    guard case .setup(let ask) = first.content else { Issue.record("Expected setup"); return }
    #expect(first.isPending && ask.editorChatId == chatId && ask.introChatId == chatId && ask.step == 0)
    #expect(ask.question?.key == "job" && ask.question?.options.count == 3 && ask.introduction.contains("This setup changes no access or permissions."))
    #expect(cards.slots(bot: "", zone: .gmt, notBefore: nil, personWrote: false).map(\.id) == ["setup"])

    func step(_ answer: SetupStep) async throws -> SetupAsk {
      let card = try #require(cards.setup)
      await cards.answer(card, .setup(answer))
      #expect(cards.activity(for: "setup").notice == nil, "\(answer): \(String(describing: cards.activity(for: "setup").notice))")
      guard case .setup(let now) = try #require(cards.setup).content else { throw CancellationError() }
      return now
    }
    #expect(try await step(.answer("Plan my week")).answers["job"] == "Plan my week")
    #expect(try await step(.skip).step == 2)
    #expect(try await step(.back).step == 1)
    #expect(try await step(.pause).isPaused)
    #expect(cards.slots(bot: "", zone: .gmt, notBefore: nil, personWrote: false).isEmpty)
    #expect(await cards.resumeSetup())
    #expect(cards.setup?.isPending == true && cards.slots(bot: "", zone: .gmt, notBefore: nil).map(\.id) == ["setup"])
    _ = try await step(.skip)
    let review = try await step(.skip)
    #expect(review.question == nil && review.brief.contains("Job: Plan my week"))

    let stale = try #require(cards.setup)
    _ = try await step(.back)
    await cards.answer(stale, .setup(.save))
    #expect(cards.activity(for: "setup").notice == .refused("Setup revision changed. Refresh before editing; your draft is retained."))
    _ = try await step(.skip)
    #expect(try await step(.save).status == "saved")
    #expect(cards.setup?.isPending == false && cards.slots(bot: "", zone: .gmt, notBefore: nil).isEmpty)
  }

  @Test func dreamingChangesReachTheServer() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_CHANGES_ORIGIN"]), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: { Issue.record("Signed out.") })
    defer { room.endSession() }
    await room.read()
    let bot = try #require(room.bots.first { $0.name == "InvestBot" } ?? room.bots.last)
    let chatId = try #require(await room.openChat(forBot: bot.id))
    let dream = room.botProfiles.dream(forBot: bot.id)
    await dream.refresh()
    #expect(dream.value?.conversation?.chatId == chatId)

    #expect(await dream.setExcluded(true) == .done)
    #expect(dream.value?.conversation?.excluded == true && dream.value?.showsDreamNow == false)
    #expect(await dream.setExcluded(false) == .done)
    #expect(dream.value?.conversation?.excluded == false && dream.value?.showsDreamNow == true)

    guard case .preview(let preview) = await dream.preview("02:30") else { Issue.record("No preview: \(dream.problem ?? "")"); return }
    #expect(preview.time == "02:30" && preview.occurrences.count == 3 && !preview.limits.isEmpty)
    #expect(await dream.configure(preview, time: "02:30") == .done)
    #expect(dream.value?.nightly?.line == "Nightly at 02:30 · \(preview.timezone)")
    #expect(await dream.configure(preview, time: "02:30") != .done, "A preview is used once.")
    #expect(await dream.turnOff() == .done)
    #expect(dream.value?.nightly?.line == "Off")

    let before = Set(dream.value?.jobs.map(\.id) ?? [])
    #expect(await dream.start() == .done)
    try await until("the dream to finish") {
      await dream.refresh()
      return dream.value?.jobs.contains { !before.contains($0.id) && !$0.running } == true
    }
    let job = try #require(dream.value?.lastReport)
    #expect(!before.contains(job.id) && !job.summary.isEmpty && !job.raw.isEmpty, "\(job.status): \(job.summary)")
    if job.rollback?.available == true {
      #expect(await dream.undo(job) == .done)
      #expect(dream.value?.jobs.first { $0.id == job.id }?.rollback?.undoneAt != nil)
    }
    #expect(await dream.start() == .done)
    if let running = dream.value?.running { #expect(await dream.stop(running) == .done) }
    try await until("the second dream to end") {
      await dream.refresh()
      return dream.value?.running == nil
    }
    #expect(dream.problem == nil)
  }
}
