import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["BOTROOM_REAL_PROFILE_ORIGIN"] != nil))
struct RealProfileGapsTests {
  private func until(_ what: String, _ met: () async -> Bool) async throws {
    for _ in 0..<480 {
      if await met() { return }
      try await Task.sleep(for: .milliseconds(250))
    }
    Issue.record("Never happened: \(what)")
  }

  private func room(_ directory: URL) throws -> RoomStore {
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_PROFILE_ORIGIN"]), allowLoopbackHTTP: true)
    return RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                     cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: { Issue.record("Signed out.") })
  }

  @Test func theProfileReadsDeliveriesTheMonthAndABotsSkillsFromTheServer() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = try room(directory)
    defer { room.endSession() }
    await room.read()
    let butler = try #require(room.bots.first { $0.name == "ButlerBot" })
    _ = try #require(await room.openChat(forBot: butler.id))
    let work = room.botProfiles.work(forBot: butler.id)
    await work.refresh()
    let lines = try #require(work.value?.deliveries)
    #expect(lines.map(\.source) == [.schedule, .wake, .helper, .delegate])
    #expect(lines.map(\.title) == ["A scheduled task", "A work item", "A helper’s report", "A teammate’s task"])
    #expect(lines.map(\.ending.sentence) == ["Delivered", "The provider credits ran out", "The conversation it was for no longer exists", "Botroom couldn’t confirm the result arrived"])
    #expect(lines[1].ending.step?.buttons == [.backup] && !lines[0].failed && lines[1].failed && lines[2].failed && lines[3].ending.unknown)

    await room.monthUsage.refresh()
    for bot in room.bots {
      #expect(room.monthUsage.line(forBot: bot.id) != .failed && room.monthUsage.line(forBot: bot.id) != .loading, "\(bot.name) month")
      let skills = room.skills(forBot: bot.id)
      await skills.page.refresh()
      let value = try #require(skills.value, "\(bot.name) skills: \(skills.page.problem?.message ?? "")")
      #expect(!value.skills.isEmpty && value.skills.allSatisfy { $0.inherited != nil && $0.global != nil && !$0.guidance.isEmpty }, "\(bot.name) skills")
    }
  }

  @Test func aGroupsAskReachesTheBotsRequestsAndSkillsChangeForOneBot() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = try room(directory)
    defer { room.endSession() }
    await room.read()
    await room.groups.read()
    let invest = try #require(room.bots.first { $0.name == "InvestBot" })
    let new = room.groups.startNewGroup()
    await new.refresh()
    new.togglePerson("account:naledi")
    new.toggleBot(invest.id)
    new.name = "Trains"
    new.text = "which train for Sam"
    await new.create()
    let groupId = try #require(new.created, "\(new.problem ?? "")")
    try await until("InvestBot asks Sam in the group") {
      await room.read()
      return room.attention.snapshot?.items.contains { $0.groupId == groupId } == true
    }
    let ask = try #require(room.attention.snapshot?.items.first { $0.groupId == groupId })
    #expect(ask.section == .waiting && ask.botId == invest.id && ask.detail == "InvestBot asks you in Trains" && !ask.anchor.isEmpty)
    let requests = RequestSections(room.attention.snapshot, botId: invest.id, botName: invest.name, list: nil)
    #expect(requests.rows.contains { $0.id == ask.id })
    await room.groups.read()
    #expect(AppLink(room.profile.address.url("/g/\(groupId)"), at: room.profile.address).map { $0.opensHere(bots: [], chatIds: [:], groups: Set(room.groups.summaries.map(\.id))) } == true)

    let mine = room.services.mySkills
    await mine.page.refresh()
    let form = SkillForm()
    form.name = "Train times"; form.description = "Use for trains."; form.body = "Check the timetable."
    #expect(await mine.save(form) != nil, "\(mine.page.problem?.message ?? "")")
    let made = try #require(mine.value?.skills.first { $0.name == "Train times" })
    #expect(made.scope.includes(invest.id))
    #expect(await mine.choose(made, forBot: invest.id, on: false), "\(mine.page.problem?.message ?? "")")
    let off = try #require(mine.value?.skills.first { $0.id == made.id })
    #expect(!off.scope.includes(invest.id) && off.scope.all)
    #expect(await mine.choose(off, forBot: invest.id, on: true))
    #expect(mine.value?.skills.first { $0.id == made.id }?.scope.bots[invest.id] == nil)

    _ = await room.openChat(forBot: invest.id)
    let built = room.skills(forBot: invest.id)
    await built.page.refresh()
    let skill = try #require(built.value?.skills.first)
    #expect(await built.change(skill.id, .enabled(!skill.enabled)), "\(built.page.problem?.message ?? "")")
    let changed = try #require(built.value?.skill(skill.id))
    #expect(changed.enabled == !skill.enabled && changed.inherited == false)
    let global = room.services.builtInSkills
    await global.page.refresh()
    #expect(global.value?.skill(skill.id)?.enabled == skill.enabled, "A bot's change stays with that bot.")
    #expect(await built.change(skill.id, .reset))
    #expect(built.value?.skill(skill.id)?.inherited == true && built.value?.skill(skill.id)?.enabled == skill.enabled)
  }
}
