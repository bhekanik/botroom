import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct NewGroupStoreTests {
  private func filled(_ desk: GroupDesk) async -> NewGroupStore {
    await desk.rooms.read()
    let store = desk.rooms.startNewGroup()
    await store.refresh()
    store.togglePerson("account:two")
    store.toggleBot("pa")
    store.name = " Lunch "
    store.text = "What should we cook?"
    return store
  }

  @Test func choicesLeaveOutYouAndBotsThatAreOnlyInGroups() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    #expect(store.choices.people.map(\.key) == ["account:two"])
    #expect(store.choices.bots.map(\.id) == ["chef", "pa", "gardener"])
    #expect(store.choices.bots.map(\.mine) == [true, true, false])
  }

  @Test func onlyAPrivateBotIsNamedInTheNotice() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    store.toggleBot("chef")
    store.toggleBot("gardener")
    #expect(store.exposed.map(\.id) == ["pa"])
    store.togglePerson("account:two")
    #expect(store.exposed.isEmpty)
  }

  @Test func theFirstMessageMakesTheGroupWithTheChosenMembers() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    store.keep = true
    #expect(store.canCreate)
    await store.create()
    #expect(store.created == "made-1")
    let body = try JSONSerialization.jsonObject(with: #require(await desk.world.body("/groups"))) as? [String: Any]
    #expect(body?["name"] as? String == "Lunch")
    #expect(body?["persistent"] as? Bool == true)
    #expect(body?["people"] as? [String] == ["account:two"])
    #expect((body?["message"] as? [String: Any])?["addressed"] as? [String] == ["pa"])
    #expect(desk.group("made-1")?.bots == ["pa"])
  }

  @Test func aGroupNeedsAPersonABotAndWords() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    store.text = "  "
    #expect(store.canCreate == false)
    store.text = String(repeating: "a", count: 4001)
    #expect(store.canCreate == false)
    store.text = "Hello"
    store.toggleBot("pa")
    #expect(store.canCreate == false)
    await store.create()
    #expect(await desk.world.total == 0)
  }

  @Test func twoBotsAreAskedOnlyWhenTheyAreNamed() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    store.toggleBot("chef")
    #expect(store.addressed.isEmpty)
    store.text = "@chef and @PA, not a@chef or @parent"
    #expect(store.addressed == ["chef", "pa"])
    store.text = "@Chefs can wait"
    #expect(store.addressed.isEmpty)
  }

  @Test func aLostReplyFindsTheGroupAndSendsNothingAgain() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    await desk.world.next(.landAndLose)
    await store.create()
    #expect(store.created == "made-1")
    #expect(await desk.world.total == 1)
    #expect(desk.rooms.conversation(for: "made-1")?.draft == "")
  }

  @Test func anUnconfirmedGroupLocksTheFormAndACheckOpensIt() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    await desk.world.next(.landAndLose)
    await desk.world.setReadsFail(true)
    await store.create()
    #expect(store.isUnconfirmed && store.created == nil)
    #expect(store.problem == "Could not confirm whether the group was made. Check again before you start it.")
    store.text = "Other words"
    store.toggleBot("chef")
    #expect(store.text == "What should we cook?" && store.bots == ["pa"])
    await store.create()
    #expect(await desk.world.total == 1)
    #expect(desk.rooms.startNewGroup() === store, "The same form comes back while its group is not confirmed.")
    await desk.world.setReadsFail(false)
    await store.refresh()
    #expect(store.created == "made-1")
    #expect(await desk.world.total == 1)
  }

  @Test func aRequestThatNeverArrivedKeepsTheWordsAndGoesAgainUnderTheSameIdentity() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    await desk.world.next(.lose)
    await store.create()
    #expect(store.created == nil && store.isUnconfirmed == false)
    #expect(store.text == "What should we cook?")
    #expect(store.canCreate)
    await store.create()
    #expect(store.created == "made-1")
    let ids = await desk.world.operationIds("/groups")
    #expect(ids.count == 2 && Set(ids).count == 1)
  }

  @Test func aRefusedGroupKeepsTheWordsAndSaysWhy() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    await desk.world.next(.refuse(400, "You can be in 64 open groups at once."))
    await store.create()
    #expect(store.problem == "You can be in 64 open groups at once.")
    #expect(store.text == "What should we cook?" && store.created == nil)
  }

  @Test func signingOutNeverOpensAGroup() async throws {
    let desk = GroupDesk()
    let store = await filled(desk)
    await desk.world.next(.signOut)
    await store.create()
    #expect(desk.signedOut == 1)
    #expect(store.created == nil)
    desk.rooms.endSession()
    #expect(store.canCreate == false)
  }
}
