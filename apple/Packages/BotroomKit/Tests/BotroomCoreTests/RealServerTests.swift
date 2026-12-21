import Foundation
import Testing
@testable import BotroomCore

private enum RealServers {
  static let origin = ProcessInfo.processInfo.environment["BOTROOM_REAL_ORIGIN"]
  static let household = ProcessInfo.processInfo.environment["BOTROOM_REAL_HOUSEHOLD_ORIGIN"]
  static let search = ProcessInfo.processInfo.environment["BOTROOM_REAL_SEARCH_ORIGIN"]
}

@MainActor @Suite(.enabled(if: RealServers.origin != nil || RealServers.household != nil || RealServers.search != nil))
struct RealServerTests {
  @Test(.enabled(if: RealServers.origin != nil)) func everyScreenReadsWhatTheServerSends() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_ORIGIN"]), allowLoopbackHTTP: true)
    var signedOut = false
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: { signedOut = true })
    defer { room.endSession() }
    await room.read()
    #expect(room.connection == .live)
    #expect(!room.bots.isEmpty)
    let waiting = try #require(room.attention.snapshot, "What waits must load.")
    #expect(!waiting.items.isEmpty)
    #expect(room.runChats.contains { $0.kind == "desk" }, "The server names each bot's own conversation.")
    for (botId, chatId) in room.chatIds { #expect(room.runChats.contains { $0.id == chatId && $0.botId == botId && $0.kind == "desk" }) }
    #expect(room.bots.contains { $0.roster?.waiting != nil }, "A waiting row must carry its words.")
    for bot in room.bots {
      guard let row = bot.roster?.waiting else { continue }
      #expect(!row.label.isEmpty && row.count > 0 && room.runChats.contains { $0.id == row.chatId })
    }
    #expect(room.accountContext?.isEmpty == false)

    func expect(_ name: String, _ value: Any?, _ problem: String?) {
      #expect(value != nil, "\(name) did not load: \(problem ?? "no reason")")
      #expect(problem == nil, "\(name): \(problem ?? "")")
    }
    await room.viewSettings.refresh()
    expect("View settings", room.viewSettings.confirmed, room.viewSettings.error)
    await room.timezonePreference.refresh()
    expect("Timezone", room.timezonePreference.value, room.timezonePreference.error)
    await room.models.refresh()
    expect("Models", room.models.value, room.models.error)
    await room.aboutYou.refresh()
    expect("About you", room.aboutYou.value, room.aboutYou.error)
    await room.usage.refresh()
    expect("Usage", room.usage.book, room.usage.error)
    await room.voicePreferences.refresh()
    expect("Voice", room.voicePreferences.value, room.voicePreferences.error)
    await room.safety.policy.refresh()
    expect("Safety", room.safety.policy.value?.policy, room.safety.policy.problem)
    await room.safety.trust.refresh()
    expect("What is allowed", room.safety.trust.value, room.safety.trust.problem)
    expect("Computer boundaries", room.safety.trust.value?.computers, nil)
    expect("Approval numbers", room.safety.trust.value?.numbers, nil)
    #expect(room.safety.trust.value?.unreadable == 0 && room.safety.policy.value?.policy?.unreadable == 0)
    await room.safety.vault.refresh()
    expect("Keys and passwords", room.safety.vault.value, room.safety.vault.problem)
    #expect(room.safety.vault.value?.unreadable == 0)
    await room.groups.read()
    expect("Groups", room.groups.fresh ? true : nil, room.groups.problem)
    for group in room.groups.summaries { #expect(group.roster != nil, "\(group.name) must carry its row.") }
    let rows = room.bots.compactMap(\.roster?.waiting?.count).reduce(0, +) + room.groups.summaries.compactMap(\.roster?.waiting?.count).reduce(0, +)
    #expect(room.attentionCount == rows, "The count must equal what the rows show.")
    let services = room.services
    await services.chatGPT.page.refresh()
    expect("ChatGPT", services.chatGPT.page.value, services.chatGPT.page.problem?.message)
    await services.openRouter.page.refresh()
    expect("OpenRouter", services.openRouter.page.value, services.openRouter.page.problem?.message)
    await services.customProviders.page.refresh()
    expect("Other providers", services.customProviders.page.value, services.customProviders.page.problem?.message)
    await services.webSearch.page.refresh()
    expect("Web search", services.webSearch.page.value, services.webSearch.page.problem?.message)
    await services.homeAssistant.page.refresh()
    expect("Home Assistant", services.homeAssistant.page.value, services.homeAssistant.page.problem?.message)
    await services.whatsApp.page.refresh()
    expect("WhatsApp", services.whatsApp.page.value, services.whatsApp.page.problem?.message)
    await services.jobSearch.page.refresh()
    expect("Job search", services.jobSearch.page.value, services.jobSearch.page.problem?.message)
    await services.tools.workspace.refresh()
    expect("Tools", services.tools.workspace.value, services.tools.workspace.problem?.message)
    #expect(services.workspace?.doctor != nil, "The owner has a doctor.")
    await room.refreshHouseholdKeys()
    #expect(room.householdKeys.contains { $0.id == "chatgpt" }, "The owner's ChatGPT sign-in can be shared: \(room.householdKeys)")
    #expect(services.workspace?.computers.isEmpty == false, "The fixture has computers.")
    await services.builtInSkills.page.refresh()
    expect("Built-in skills", services.builtInSkills.value, services.builtInSkills.page.problem?.message)
    #expect(services.builtInSkills.value?.skills.allSatisfy { !$0.guidance.isEmpty && !$0.versions.isEmpty } == true)
    await services.mySkills.page.refresh()
    expect("Your skills", services.mySkills.value, services.mySkills.page.problem?.message)
    await services.apps.page.refresh()
    expect("App connections", services.apps.value, services.apps.page.problem?.message)
    await services.outsideServices.refresh()
    expect("Services", services.outsideServices.value, services.outsideServices.problem?.message)
    #expect(services.outsideServices.value?.services(matching: "").isEmpty == false && services.outsideServices.value?.technologies(matching: "").isEmpty == false)
    await services.connection.refresh()
    expect("Connection", services.connection.value, services.connection.problem?.message)
    #expect(services.connection.value?.isHidden == false)
    await services.computers.page.refresh()
    expect("Computers", services.computers.value, services.computers.page.problem?.message)
    #expect(services.computers.value?.machines.isEmpty == false && services.computers.value?.machines.allSatisfy { $0.access != nil } == true)
    for filter in DoctorFilter.allCases {
      await services.doctor.page(filter).refresh()
      expect("Doctor \(filter.rawValue)", services.doctor.page(filter).value, services.doctor.page(filter).problem?.message)
    }
    await services.activity.refresh()
    expect("Activity", services.activity.value, services.activity.problem?.message)
    #expect(services.activity.value?.activity.isEmpty == false)
    await services.approvalNumbers.refresh()
    expect("Approval numbers", services.approvalNumbers.value, services.approvalNumbers.problem?.message)
    await services.tokens.page.refresh()
    if services.tokens.page.problem?.message != "Tokens are unavailable." { expect("Tokens", services.tokens.page.value, services.tokens.page.problem?.message) }

    for bot in room.bots {
      let chatId = try #require(await room.openChat(forBot: bot.id))
      let profile = room.botProfiles.store(forBot: bot.id)
      await profile.refresh()
      expect("\(bot.name) profile", profile.value, profile.readError)
      let memory = room.botProfiles.memory(forBot: bot.id)
      await memory.refresh()
      expect("\(bot.name) memory", memory.value, memory.readError)
      expect("\(bot.name) permissions and secrets", profile.value?.safety, nil)
      let trust = room.safety.trust(forBot: bot.id)
      await trust.refresh()
      expect("\(bot.name) trust", trust.value, trust.readError)
      let library = room.botProfiles.library(forBot: bot.id)
      await library.refresh()
      expect("\(bot.name) library", library.items, library.filesError)
      expect("\(bot.name) pages", library.pages, nil)
      let work = room.botProfiles.work(forBot: bot.id)
      await work.refresh()
      expect("\(bot.name) work", work.value, work.readError)
      let requests = room.botProfiles.requests(forBot: bot.id)
      await requests.refresh()
      expect("\(bot.name) requests", requests.list, requests.readError)
      let computer = room.botProfiles.computer(forBot: bot.id)
      await computer.refresh()
      expect("\(bot.name) computer", computer.value, computer.readError)
      let cards = room.cards(chatId: chatId)
      await cards.refresh()
      #expect(cards.phase == .loaded, "\(bot.name) cards")
      let conversation = try #require(room.conversation(forBot: bot.id))
      await conversation.open()
      #expect(conversation.phase == .loaded, "\(bot.name) conversation: \(conversation.phase)")
    }
    #expect(!signedOut)
  }

  @Test(.enabled(if: RealServers.origin != nil)) func everySetupTheServerSendsIsReadable() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let origin = try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_ORIGIN"])
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    var seen = 0
    for bot in room.bots {
      let chatId = try #require(await room.openChat(forBot: bot.id))
      var request = URLRequest(url: address.url("/api/v1/workspace?chat=\(chatId)&transcript=none"))
      request.setValue("\(address.sessionCookieName)=fixture", forHTTPHeaderField: "Cookie")
      let (body, _) = try await URLSession.shared.data(for: request)
      let data = try #require((try JSONSerialization.jsonObject(with: body) as? [String: Any])?["data"] as? [String: Any])
      guard let sent = data["onboarding"] as? [String: Any] else { continue }
      seen += 1
      let cards = room.cards(chatId: chatId)
      await cards.refresh()
      let card = try #require(cards.setup, "\(bot.name)'s setup must be readable.")
      guard case .setup(let ask) = card.content else { Issue.record("Expected setup"); continue }
      #expect(ask.botId == bot.id && ask.status == sent["status"] as? String && card.revision == sent["revision"] as? Int)
      #expect(ask.question?.text == (sent["question"] as? [String: Any])?["question"] as? String && ask.brief == sent["brief"] as? String)
    }
    #expect(seen > 0, "The fixture's bots start setup.")
  }

  @Test(.enabled(if: RealServers.origin != nil)) func dreamingReadsWhatTheServerSends() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_ORIGIN"]), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: { Issue.record("Signed out.") })
    defer { room.endSession() }
    await room.read()
    #expect(!room.bots.isEmpty)
    for bot in room.bots {
      let chatId = try #require(await room.openChat(forBot: bot.id))
      let dream = room.botProfiles.dream(forBot: bot.id)
      await dream.refresh()
      let value = try #require(dream.value, "\(bot.name) dreaming: \(dream.readError ?? "no reason")")
      #expect(value.chatId == chatId && value.available && value.nightly != nil, "\(bot.name) dreaming must be the owner's.")
      #expect(value.conversation?.chatId == chatId && (value.conversation?.revision ?? 0) > 0, "\(bot.name) must carry its conversation's revision.")
      for job in value.jobs { #expect(!job.status.isEmpty && job.created != nil && !job.summary.isEmpty, "\(bot.name) job \(job.id)") }
    }
  }

  @Test(.enabled(if: RealServers.origin != nil)) func theRoomReadsEachBotsActivityAsTheServerSendsIt() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let origin = try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_ORIGIN"])
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    let researcher = try #require(room.bots.first { $0.name == "Researcher" })
    let asker = try #require(room.bots.first { $0.name == "DevBot" })
    let desk = try #require(room.chatIds[asker.id])
    let body = CommandClient.submitBody(operationId: CommandClient.newOperationId(), text: "Check the CI failures on main and summarise them.")
    guard case .accepted = await CommandClient().submit(address, cookie: "fixture", chatId: desk, body: body) else {
      Issue.record("The fixture server did not start DevBot's run")
      return
    }
    let end = ContinuousClock.now.advanced(by: .seconds(20))
    while ContinuousClock.now < end, room.bots.first(where: { $0.id == asker.id })?.activity?.with == nil {
      try await Task.sleep(for: .milliseconds(250))
      await room.read()
    }
    #expect(room.bots.first { $0.id == asker.id }?.activity?.with == researcher.id, "DevBot asks Researcher through message_bot")
    var request = URLRequest(url: try #require(URL(string: origin + "/api/v1/state")))
    request.setValue("\(address.sessionCookieName)=fixture", forHTTPHeaderField: "Cookie")
    let (data, _) = try await URLSession.shared.data(for: request)
    let sent = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    let raw = try #require((sent["data"] as? [String: Any])?["bots"] as? [[String: Any]])
    #expect(raw.contains { ($0["activity"] as? [String: Any])?["with"] is String }, "The server must send a real with")
    let known: Set<String> = ["idle", "thinking", "writing", "working", "waiting", "needs-you", "done", "failed", "offline", "dreaming", "helping"]
    let fields: Set<String> = ["state", "chatId", "label", "since", "needsYou", "with"]
    #expect(!raw.isEmpty && raw.count == room.bots.count)
    for item in raw {
      let id = try #require(item["id"] as? String)
      let bot = try #require(room.bots.first { $0.id == id })
      let activity = try #require(item["activity"] as? [String: Any], "\(id) has no activity")
      #expect(Set(activity.keys).isSubset(of: fields), "The room reads \(fields.sorted()), the server sent \(activity.keys.sorted())")
      let state = try #require(activity["state"] as? String)
      #expect(known.contains(state), "\(state) is not a state the room knows")
      #expect(bot.activity?.label == activity["label"] as? String)
      #expect(bot.activity?.with == activity["with"] as? String)
      #expect(bot.activity?.chatId == activity["chatId"] as? String)
    }
    let settings = (sent["data"] as? [String: Any])?["settings"] as? [String: Any]
    #expect(room.timeZone?.identifier == settings?["timezone"] as? String)
  }

  @Test(.enabled(if: RealServers.search != nil)) func aSearchWithNoKeyShowsTheSetupCardAndAKeyResumesIt() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(RealServers.search), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    let store = room.services.webSearch
    await store.page.refresh()
    if store.value?.connected == true { #expect(await store.remove()) }
    #expect(store.value?.connected == false, "The search server starts with no key.")
    let bot = try #require(room.bots.first { $0.name == "PA" })
    _ = try #require(await room.openChat(forBot: bot.id))
    let conversation = try #require(room.conversation(forBot: bot.id))
    await room.composer(forBot: bot.id).ask("Search the web for search API prices", working: false)?.value
    var mark: SearchSetupMark?
    let end = ContinuousClock.now.advanced(by: .seconds(30))
    while ContinuousClock.now < end, mark == nil {
      await conversation.open()
      mark = conversation.window?.searchSetups.last
      if mark == nil { try await Task.sleep(for: .milliseconds(250)) }
    }
    let found = try #require(mark, "The default view keeps a mark for the search that found no key.")
    #expect(found.resumable, "The server watches for the key, so the request resumes.")
    #expect(SearchSetupMark.slots(conversation.window?.searchSetups ?? [], notBefore: nil).map(\.id) == [found.slotId])
    guard case .needed(let intro, let resumes) = SearchSetupCard.state(store.value, failed: false, resumable: found.resumable) else {
      Issue.record("The card asks for a key")
      return
    }
    #expect(intro.hasPrefix("Your account has no search provider yet. Tavily is the default:"))
    #expect(resumes != nil)
    #expect(await store.save(SecretText("tvly-fixture-0123456789abcdef")), "\(String(describing: store.page.error(for: WebSearchStore.Key.save)))")
    #expect(SearchSetupCard.state(store.value, failed: false, resumable: true) == .ready("Web search is set up. Botroom resumes this request if it is still eligible."))
    var resumed = false
    let answered = ContinuousClock.now.advanced(by: .seconds(30))
    while ContinuousClock.now < answered, !resumed {
      await conversation.open()
      resumed = conversation.window?.messages.contains { $0.speaker == .bot && $0.text.contains("Here are the main options") } == true
      if !resumed { try await Task.sleep(for: .milliseconds(250)) }
    }
    #expect(resumed, "The key resumes the request once, with no new ask.")
  }

  @Test(.enabled(if: RealServers.household != nil)) func aHandoffsThreadTakesTheComposersSend() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(RealServers.household), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    let researcher = try #require(room.bots.first { $0.name == "Researcher" })
    let asker = try #require(room.bots.first { $0.name == "DevBot" })
    let desk = try #require(room.chatIds[asker.id])
    let body = CommandClient.submitBody(operationId: CommandClient.newOperationId(), text: "Check the CI failures on main and summarise them.")
    guard case .accepted = await CommandClient().submit(address, cookie: "fixture", chatId: desk, body: body) else {
      Issue.record("The fixture server did not start DevBot's run")
      return
    }
    var handoff: RunChat?
    let end = ContinuousClock.now.advanced(by: .seconds(30))
    while ContinuousClock.now < end, handoff == nil {
      await room.read()
      handoff = room.runChats.first { $0.botId == researcher.id && $0.kind == nil && $0.groupId == nil }
      if handoff == nil { try await Task.sleep(for: .milliseconds(250)) }
    }
    let chat = try #require(handoff, "DevBot hands the work to Researcher in a chat of its own.")
    #expect(chat.canSend == true, "The server lets the owner write in a hand-off's chat.")
    #expect(room.canWrite(inThread: chat.id))
    let context = try #require(await room.readThreadContext(chatId: chat.id, botId: researcher.id))
    #expect(context.chatId == chat.id)
    #expect(context.access.canWrite)
    #expect(await room.readThreadContext(chatId: chat.id, botId: asker.id) == nil)
    let composer = room.composer(forThread: chat.id, botId: researcher.id)
    if chat.lastRunStatus == "running" {
      await composer.stop()
      var running = true
      let stopped = ContinuousClock.now.advanced(by: .seconds(20))
      while ContinuousClock.now < stopped, running {
        try await Task.sleep(for: .milliseconds(250))
        await room.read()
        running = room.runChats.first { $0.id == chat.id }?.lastRunStatus == "running"
      }
      #expect(!running, "Stop in the thread stops the hand-off's run.")
    }
    let words = "Add the failing job names, please. \(UUID().uuidString.prefix(6))"
    composer.draft = words
    await composer.send(working: false)
    #expect(composer.acceptedSendCount == 1, "The send lands: \(String(describing: composer.notice))")
    #expect(room.composer(forBot: researcher.id).recoverable.isEmpty, "The bot's own conversation holds nothing the thread sent.")
    let conversation = room.conversation(chatId: chat.id)
    var landed = false
    let read = ContinuousClock.now.advanced(by: .seconds(20))
    while ContinuousClock.now < read, !landed {
      await conversation.open()
      landed = conversation.window?.messages.contains { $0.speaker == .person && $0.text == words } == true
      if !landed { try await Task.sleep(for: .milliseconds(250)) }
    }
    #expect(landed, "The words are in the hand-off's own transcript.")
    #expect(room.chatIds[researcher.id] != chat.id, "The bot's own conversation stays its desk.")
  }

  @Test(.enabled(if: RealServers.household != nil)) func aBotThePersonSeesOnlyInAGroupStaysOutOfTheRoomAndTheList() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let origin = try #require(RealServers.household)
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let owner = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                          cookie: "fixture", cache: RosterCache(base: directory.appending(path: "owner")), storageBase: directory.appending(path: "owner"), onSignedOut: {})
    defer { owner.endSession() }
    await owner.read()
    let shared = try #require(owner.bots.first { $0.name == "BudgetBot" })
    var create = URLRequest(url: try #require(URL(string: origin + "/api/v1/groups")))
    create.httpMethod = "POST"
    create.setValue("application/json", forHTTPHeaderField: "Content-Type")
    create.setValue(origin, forHTTPHeaderField: "Origin")
    create.setValue("\(address.sessionCookieName)=fixture", forHTTPHeaderField: "Cookie")
    create.httpBody = try JSONSerialization.data(withJSONObject: [
      "name": "Room check", "people": ["account:naledi"], "botIds": [shared.id], "persistent": false, "operationId": CommandClient.newOperationId(),
    ])
    let (_, reply) = try await URLSession.shared.data(for: create)
    #expect((reply as? HTTPURLResponse)?.statusCode == 201, "Start the fixture server with FIXTURE_HOUSEHOLD=1")

    let naledi = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "naledi", name: "Naledi", email: "naledi@example.test")),
                           cookie: "fixture; fixture-account=naledi", cache: RosterCache(base: directory.appending(path: "naledi")),
                           storageBase: directory.appending(path: "naledi"), onSignedOut: {})
    defer { naledi.endSession() }
    await naledi.read()
    var request = URLRequest(url: try #require(URL(string: origin + "/api/v1/state")))
    request.setValue("\(address.sessionCookieName)=fixture; fixture-account=naledi", forHTTPHeaderField: "Cookie")
    let (data, _) = try await URLSession.shared.data(for: request)
    let body = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    let raw = try #require((body["data"] as? [String: Any])?["bots"] as? [[String: Any]])
    let sentGroupOnly = Set(raw.compactMap { item in ((item["access"] as? [String: Any])?["groupOnly"] as? Bool) == true ? item["id"] as? String : nil })
    #expect(sentGroupOnly.contains(shared.id), "The server marks \(shared.name) group-only for Naledi")
    #expect(Set(naledi.bots.filter(\.groupOnly).map(\.id)) == sentGroupOnly)
    #expect(naledi.bots.contains { $0.id == shared.id })
    #expect(!naledi.rosterBots.contains { $0.id == shared.id }, "The room and the bot list read rosterBots")
    #expect(owner.rosterBots.map(\.id) == owner.bots.map(\.id), "The owner sees every bot")
  }
}
