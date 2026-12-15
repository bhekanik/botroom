import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct GroupChangeStoreTests {
  @Test func addingRemovingRenamingKeepingAndRestoringShowWhatTheServerHolds() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    #expect(await store.make(.addBot("gardener"), done: "Added Gardener"))
    #expect(store.notice == "Added Gardener")
    #expect(desk.group()?.bots == ["chef", "pa", "gardener"])
    #expect(await store.make(.removeBot("pa")))
    #expect(desk.group()?.bots == ["chef", "gardener"])
    #expect(await store.make(.removePerson("account:two")))
    #expect(desk.group()?.people.map(\.key) == ["owner"])
    #expect(await store.make(.keep(true)))
    #expect(desk.group()?.persistent == true)
    await desk.world.change("g1") { $0.archived = true }
    await desk.rooms.read()
    #expect(await store.make(.restore))
    #expect(desk.group()?.archived == false)
    #expect(await desk.world.total == 5)
    #expect(store.problem == nil)
  }

  @Test(arguments: [GroupChange.addBot("gardener"), .removeBot("pa"), .removePerson("account:two"), .keep(true), .leave])
  func aLostReplyIsReadBackAndTheChangeIsNeverSentTwice(change: GroupChange) async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    await desk.world.next(.landAndLose)
    #expect(await store.make(change, done: "Done"))
    #expect(store.notice == "Done")
    #expect(store.problem == nil)
    #expect(change.landed(in: desk.group()))
    #expect(await desk.world.total == 1)
  }

  @Test func aLostReplyThatCannotBeReadBackLocksChangesUntilACheckSucceeds() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    await desk.world.next(.landAndLose)
    await desk.world.setReadsFail(true)
    #expect(await store.make(.addBot("gardener")) == false)
    #expect(store.problem == "Could not confirm your change. Check again before changing this group.")
    #expect(store.canChange == false)
    #expect(await store.make(.keep(true)) == false)
    #expect(await desk.world.total == 1)
    await desk.world.setReadsFail(false)
    await store.refresh()
    #expect(store.canChange)
    #expect(store.problem == nil)
    #expect(desk.group()?.bots.contains("gardener") == true)
    #expect(await store.make(.addBot("gardener")))
    #expect(await desk.world.total == 1, "A bot that is already in the group is not added again.")
  }

  @Test func aRefusedChangeShowsTheServersWordsAndKeepsTheGroup() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    await desk.world.next(.refuse(400, "Only Gardener’s owner can add it to a group with people it isn’t shared with."))
    #expect(await store.make(.addBot("gardener")) == false)
    #expect(store.problem == "Only Gardener’s owner can add it to a group with people it isn’t shared with.")
    #expect(store.notice == nil)
    #expect(desk.group()?.bots == ["chef", "pa"])
    #expect(store.canChange)
  }

  @Test func aChangeOnAnOldRevisionIsCheckedAgainstTheNewOne() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    let seen = try #require(desk.group()?.revision)
    await desk.world.change("g1") { $0.bots = ["chef"]; $0.name = "Renamed elsewhere" }
    await desk.world.next(.refuse(400, "A group needs at least one bot."))
    #expect(await store.make(.removeBot("chef")) == false)
    #expect(store.problem == "A group needs at least one bot.")
    let now = try #require(desk.group())
    #expect(now.revision > seen)
    #expect(now.bots == ["chef"] && now.name == "Renamed elsewhere")
  }

  @Test func anOlderReadThatEndsLateNeverReplacesANewerRevision() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    await desk.world.holdRead()
    let late = Task { await desk.rooms.read() }
    await desk.world.waitUntilHeld()
    #expect(await store.make(.keep(true)))
    let revision = desk.group()?.revision
    await desk.world.releaseRead()
    await late.value
    #expect(desk.group()?.persistent == true)
    #expect(desk.group()?.revision == revision)
  }

  @Test func leavingTakesTheGroupAwayAndASecondChangeIsNotSent() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    #expect(await store.make(.leave))
    #expect(desk.group() == nil)
    #expect(desk.rooms.leaving == ["g1"])
    #expect(await store.make(.keep(true)) == false)
    #expect(await desk.world.total == 1)
  }

  @Test func aRefusedLeaveKeepsTheGroupAndAGroupRemovedElsewhereIsNotMarkedAsLeftHere() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    await desk.world.next(.refuse(503, "Try again."))
    #expect(await store.make(.leave) == false)
    #expect(desk.rooms.leaving.isEmpty)
    #expect(desk.group() != nil)
    await desk.world.remove("g1")
    await desk.rooms.read()
    #expect(desk.group() == nil)
    #expect(desk.rooms.leaving.isEmpty)
  }

  @Test func signingOutDuringAChangeEndsItAndDropsItsReply() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    await desk.world.next(.signOut)
    #expect(await store.make(.keep(true), done: "This group is kept") == false)
    #expect(desk.signedOut == 1)
    #expect(store.notice == nil)
    #expect(store.canChange == false)
    desk.rooms.endSession()
    #expect(desk.rooms.summaries.isEmpty && desk.rooms.choices == GroupChoices())
    #expect(await store.make(.leave) == false)
    #expect(await desk.world.total == 1)
  }

  @Test func bodiesCarryOnlyWhatChanged() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    await store.make(.addBot("gardener"))
    await store.make(.keep(true))
    let bodies = await desk.world.keys()
    #expect(bodies == [["botId", "add", "operationId"], ["persistent", "operationId"]])
  }

  @Test func ownerCanAddAPersonBackToAGroup() async throws {
    let desk = GroupDesk()
    let store = await desk.changes()
    #expect(await store.make(.removePerson("account:two"), done: "Removed Naledi"))
    #expect(desk.group()?.people.map(\.key) == ["owner"])
    await desk.world.next(.landAndLose)
    #expect(await store.make(.addPerson("account:two"), done: "Added Naledi"))
    #expect(store.notice == "Added Naledi")
    #expect(desk.group()?.people.map(\.key) == ["owner", "account:two"])
    let sent = try #require(await desk.world.body("members"))
    let fields = try #require(JSONSerialization.jsonObject(with: sent) as? [String: Any])
    #expect(fields["person"] as? String == "account:two" && fields["add"] as? Bool == true && fields["operationId"] is String)
  }
}
