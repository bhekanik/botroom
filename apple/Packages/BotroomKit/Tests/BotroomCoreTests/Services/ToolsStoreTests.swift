import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ToolsStoreTests {
  private let fixtures = ServiceFixtures.self

  private func workspace(checks: Bool = true, owner: Bool = true) -> HTTPResult {
    let check = #"{"workerId":"linuxbox","computer":"LinuxBox","email":"a@example.com","service":"drive","label":"Google Drive","code":"api_off","message":"Off.","fix":"Turn it on, then ask again.","link":null,"checked":1}"#
    return SettingsServer.ok(#"""
    {"bots":[],"viewer":{"owner":\#(owner),"ownerName":"Alex"},
     "workers":[{"id":"linuxbox","name":"LinuxBox","online":true,"revoked":0,"tools":{"offered":["gog","gh"],"on":["gog"],"revision":1},"inventory":{"capabilities":["tool:gog"]}},
                {"id":"old","name":"Old","online":true,"revoked":1,"tools":{"offered":["gog"],"on":["gog"],"revision":1}}],
     "localTools":[{"id":"ms_todo","name":"Microsoft To Do","available":false,"permissions":"Reads","description":"Lists."}],
     "outsideTools":[{"id":"job_search","usingHouseholdKey":true}],"connectorChecks":[\#(checks ? check : "")]}
    """#)
  }

  private func store(_ page: String, _ pages: [HTTPResult], _ posts: [SettingsServer.Post] = []) -> (ToolsStore, SettingsServer) {
    let server = SettingsServer(page: page, pages: pages, posts: posts)
    return (ToolsStore(fixtures.account(server)), server)
  }

  @Test func theRowsUseTheWebsWords() async throws {
    let (store, _) = store("/api/v1/workspace", [workspace()])
    await store.workspace.refresh()
    let value = try #require(store.workspace.value)
    #expect(value.computerTools == [.init(id: "linuxbox", name: "LinuxBox", help: "gog, gh (not found)", value: "1 of 2 on")])
    #expect(store.googleOnComputers == "On your computer: ready on LinuxBox" && value.jobSearchUsesHouseholdKey)
    #expect(value.storageNotice(available: true) == nil && value.storageNotice(available: false)?.hasPrefix("Botroom can’t save keys yet") == true)
    let (member, _) = self.store("/api/v1/workspace", [workspace(owner: false)])
    await member.workspace.refresh()
    #expect(member.workspace.value?.storageNotice(available: false, what: "the token") == "Alex needs to finish setting up Botroom before it can save the token.")
  }

  @Test func googleListsWhatIsConnected() async {
    let (store, _) = store("/api/v1/managed-connections", [SettingsServer.ok(#"{"apps":[{"id":"googledrive","connections":[{"state":"ready"}]},{"id":"googlesuper","connections":[{"state":"ready","access":["docs_read"]}]},{"id":"googlecalendar","connections":[{"state":"expired"}]}]}"#)])
    #expect(store.googleApps == "App connections: checking…")
    await store.google.refresh()
    #expect(store.googleApps == "App connections: Drive, Docs connected")
  }

  @Test func pageExpirySendsTheContextAndReadsALostReplyBack() async throws {
    let (store, server) = store("/api/v1/page-settings", [SettingsServer.ok(#"{"expiryDays":30}"#), SettingsServer.ok(#"{"expiryDays":90}"#)], [.lost])
    await store.pages.refresh()
    await store.keepPages(90, context: nil)
    await store.keepPages(12, context: "ctx")
    await store.keepPages(30, context: "ctx")
    #expect(await server.sent.isEmpty)
    await store.keepPages(90, context: "ctx")
    #expect(store.pages.value == 90 && store.pages.problem == nil)
    #expect(try await server.body(0) == #"{"context":"ctx","expiryDays":90}"#)
    #expect(await server.sent.count == 1)
  }

  @Test func aCheckThatDoesNotConfirmSaysSo() async throws {
    let (store, server) = store("/api/v1/workspace", [workspace(), workspace(), workspace(checks: false)], [.reply(SettingsServer.ok(#"{"code":"api_off"}"#)), .reply(SettingsServer.ok(#"{"code":"ok"}"#))])
    await store.workspace.refresh()
    let check = try #require(store.workspace.value?.checks.first)
    #expect(await !store.recheck(check))
    #expect(store.workspace.error(for: ToolsStore.checkKey(check)) == "This check did not confirm the connection. Follow the steps above, then check again.")
    #expect(await store.recheck(check))
    #expect(store.workspace.value?.checks.isEmpty == true)
    #expect(try await server.body(0) == #"{"email":"a@example.com","service":"drive","workerId":"linuxbox"}"#)
  }

  @Test func endingTheSessionStopsEveryPage() async {
    let server = SettingsServer(page: "/api/v1/providers/openrouter", pages: [fixtures.openRouter(last4: "71x9")])
    let services = RoomServices(address: try! BotroomAddress.parse("room.example.com"), cookie: "fixture", http: server, isCurrent: { true }, onSignedOut: {})
    await services.openRouter.page.refresh()
    services.suspend()
    let before = await server.requests.count
    #expect(!services.openRouter.page.canChange)
    #expect(await !services.openRouter.remove())
    await services.webSearch.page.refresh()
    await services.jobSearch.page.refresh()
    await services.tools.workspace.refresh()
    #expect(await server.requests.count == before)
  }
}
