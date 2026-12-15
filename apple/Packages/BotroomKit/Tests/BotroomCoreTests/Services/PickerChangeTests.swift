import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct PickerChangeTests {
  private func workspace(owner: Bool = true, show: String = "", hide: String = "", revision: Int = 3) -> HTTPResult {
    SettingsServer.ok(#"""
    {"bots":[],"viewer":{"owner":\#(owner)},
     "models":[{"provider":"openai","id":"new","name":"New","curated":true,"visible":true},{"provider":"openai","id":"old","name":"Old","older":true,"visible":false},
               {"provider":"openrouter","id":"paid","payPerUse":true},{"provider":"custom-1","id":"mine","custom":true}],
     "modelSettings":{"picker":{"show":[\#(show)],"hide":[\#(hide)],"revision":\#(revision)},"jobs":{"new_bot":{"chosen":null,"revision":0}}}}
    """#)
  }

  private func store(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = []) async -> (ModelsStore, SettingsServer) {
    let server = SettingsServer(page: "/api/v1/workspace", pages: pages, posts: posts)
    let store = ModelsStore(address: try! BotroomAddress.parse("room.example.com"), cookie: "fixture", http: server, isCurrent: { true }, onSignedOut: {})
    await store.refresh()
    return (store, server)
  }

  @Test func onlyTheSubscriptionsModelsAreListedAndEachKnowsItsList() async throws {
    let (store, _) = await store([workspace()])
    let value = try #require(store.value)
    #expect(value.pickerRows.map(\.id) == ["new"] && value.olderPickerRows.map(\.id) == ["old"])
    #expect(value.showing("new", false) == .picker(show: [], hide: ["new"]))
    #expect(value.showing("old", true) == .picker(show: ["old"], hide: []))
    #expect(value.showing("paid", true) == nil)
  }

  @Test func aChangeSendsTheRevisionItReadAndUndoSendsTheNewOne() async throws {
    let (store, server) = await store([workspace(), workspace(hide: #""new""#, revision: 9), workspace(revision: 10)], [.reply(SettingsServer.ok(#"{"revision":9}"#)), .reply(SettingsServer.ok(#"{"revision":10}"#))])
    let change = try #require(store.value?.showing("new", false))
    #expect(await store.set(change))
    #expect(store.undo?.words == "Models in pickers changed")
    #expect(await store.undoLast())
    #expect(try await server.body(0) == #"{"expectedRevision":3,"value":{"hide":["new"],"show":[]}}"#)
    #expect(try await server.body(1) == #"{"expectedRevision":9,"id":9}"#)
    #expect(await server.sent.map { $0.url?.path } == ["/api/v1/model-settings/picker", "/api/v1/model-settings/picker/undo"])
  }

  @Test func aStaleRevisionIsRefusedAndTheNewerListIsShown() async throws {
    let stale = SettingsServer.refusal("A newer edit exists; reopen Settings to load it.", status: 409)
    let (store, server) = await store([workspace(), workspace(show: #""old""#, revision: 8)], [.reply(stale)])
    let change = try #require(store.value?.showing("new", false))
    #expect(await !store.set(change))
    #expect(store.error(for: .picker) == "A newer edit exists; reopen Settings to load it." && store.value?.picker?.revision == 8)
    #expect(await server.sent.count == 1)
  }

  @Test func aLostReplyIsReadBackOnce() async throws {
    let (store, server) = await store([workspace(), workspace(hide: #""new""#, revision: 9)], [.lost])
    let change = try #require(store.value?.showing("new", false))
    #expect(await store.set(change))
    #expect(store.undo == nil)
    #expect(await server.sent.count == 1)
  }

  @Test func aMemberIsRefusedByTheServerWithItsWords() async throws {
    let refused = SettingsServer.refusal("Only the workspace owner can change which models are used.", status: 403)
    let (store, _) = await store([workspace(owner: false)], [.reply(refused)])
    #expect(store.value?.owner == false)
    let change = try #require(store.value?.showing("new", false))
    #expect(await !store.set(change))
    #expect(store.error(for: .picker) == "Only the workspace owner can change which models are used.")
  }
}
