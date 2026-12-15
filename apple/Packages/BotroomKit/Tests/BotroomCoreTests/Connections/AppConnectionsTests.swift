import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct AppConnectionsTests {
  private let path = "/api/v1/managed-connections"

  private func connection(_ id: String, _ state: String, label: String = "a@example.com", identity: String? = "a@example.com", reconnecting: Bool = false, extra: String = "") -> String {
    #"{"id":"\#(id)","identity":\#(identity.map { "\"\($0)\"" } ?? "null"),"label":"\#(label)","state":"\#(state)","reconnecting":\#(reconnecting)\#(extra)}"#
  }

  private func view(google: String = "", github: String = "", available: Bool = true) -> String {
    #"{"available":\#(available),"notice":"Bots can read from these accounts.","apps":[{"id":"googlesuper","name":"Google","connections":[\#(google)]},{"id":"github","name":"GitHub","connections":[\#(github)]}]}"#
  }

  private func make(_ views: [String], _ posts: [SettingsServer.Post]) -> (AppConnectionsStore, SettingsServer) {
    let server = SettingsServer(page: path, pages: views.map(SettingsServer.ok), posts: posts)
    return (AppConnectionsStore(ServiceFixtures.account(server)), server)
  }

  @Test func connectingSendsTheChosenServicesAndOpensOnlyAnHTTPSLink() async throws {
    let pending = connection("c1", "pending", label: "", identity: nil, extra: #","pendingSignIn":{"startedAt":1,"services":["calendar","gmail"]}"#)
    let (store, server) = make([view()], [.reply(SettingsServer.ok(#"{"view":\#(view(google: pending)),"connect":{"connectionId":"c1","url":"https://connect.example.test/link/1"}}"#))])
    await store.page.refresh()
    let google = try #require(store.value?.apps.first)
    #expect(await store.connect(google) == nil)
    #expect(await server.sent.isEmpty)
    let url = await store.connect(google, services: [.gmail, .calendar])
    #expect(url?.absoluteString == "https://connect.example.test/link/1")
    #expect(try await server.body(0) == #"{"action":"connect","app":"googlesuper","services":["calendar","gmail"]}"#)
    let made = try #require(store.value?.connection("c1"))
    #expect(store.link(for: made) == url && google.title(of: made) == "Google sign-in pending")
    #expect(made.startedWords(Locale(identifier: "en_GB"), zone: .gmt)?.hasPrefix("Requested Calendar, Gmail · Started ") == true)
    for text in ["http://connect.example.test/", "javascript:alert(1)", "https://user:pass@connect.example.test/", "https:///x"] { #expect(AppConnectionsStore.signInURL(text) == nil, "\(text)") }
  }

  @Test func aLinkTheAppDoesNotOpenIsNotKept() async throws {
    let (store, _) = make([view()], [.reply(SettingsServer.ok(#"{"view":\#(view(github: connection("g1", "pending", label: "", identity: nil))),"connect":{"connectionId":"g1","url":"http://evil.example/"}}"#))])
    await store.page.refresh()
    let github = try #require(store.value?.apps.last)
    #expect(await store.connect(github) == nil)
    #expect(store.link == nil && store.page.error(for: AppConnectionsStore.Key.connect("github")) == AppConnectionsStore.badLink)
  }

  @Test func aLostConnectIsReadBackAndNotSentAgain() async throws {
    let (store, server) = make([view(), view(github: connection("g1", "pending", label: "", identity: nil))], [.lost])
    await store.page.refresh()
    #expect(await store.connect(try #require(store.value?.apps.last)) == nil)
    #expect(store.page.problem == nil && store.link == nil && store.value?.connection("g1")?.isPending == true)
    #expect(await server.sent.count == 1)
  }

  @Test func aLostRemoveThatDidNotHappenSaysSo() async throws {
    let ready = connection("c1", "ready")
    let (store, server) = make([view(google: ready)], [.lost])
    await store.page.refresh()
    await store.remove(try #require(store.value?.connection("c1")))
    #expect(store.page.error(for: AppConnectionsStore.Key.remove("c1")) == ServicePage<AppConnections>.unconfirmed && store.notice == nil)
    #expect(await server.sent.count == 1)
  }

  @Test func removingSaysWhatTheServerSaid() async throws {
    let ready = connection("c1", "ready")
    let (store, _) = make([view(google: ready)], [.reply(SettingsServer.ok(#"{"view":\#(view(google: connection("c1", "removing"))),"notice":"Try Remove again later."}"#)), .reply(SettingsServer.ok(#"{"view":\#(view())}"#))])
    await store.page.refresh()
    await store.remove(try #require(store.value?.connection("c1")))
    #expect(store.notice == "Try Remove again later.")
    await store.remove(try #require(store.value?.connection("c1")))
    #expect(store.notice == "Removed. Your bots can no longer use it." && store.value?.connection("c1") == nil)
  }

  @Test func anAccountTheAppCannotDescribeIsSaidSo() throws {
    let wire = SettingsServer.ok(view(google: [connection("c1", "ready", extra: #","access":["gmail_read","drive_search"]"#), connection("c2", "ready", extra: #","access":["mail_everything"]"#), connection("c3", "borrowed")].joined(separator: ",")))
    let value = try #require(ServiceEnvelope<AppConnections>.decode(wire.body))
    let found = value.apps[0].connections
    #expect(found.map(\.isDescribed) == [true, false, false])
    #expect(found[0].accessWords == "Access: Read Gmail, Search Drive" && found[0].services == [.gmail, .drive])
    #expect(value.apps[0].canReconnect(found[0]) && value.apps[0].connectWords == "Connect another Google" && value.apps[1].connectWords == "Connect GitHub")
  }

  @Test func reconnectingNamesTheAccountAndCheckKeepsTheLink() async throws {
    let stale = connection("g1", "needs_reconnect", label: "octo", identity: "octo"), waiting = connection("g1", "needs_reconnect", label: "octo", identity: "octo", reconnecting: true)
    let (store, server) = make([view(github: stale)], [
      .reply(SettingsServer.ok(#"{"view":\#(view(github: waiting)),"connect":{"connectionId":"g1","url":"https://connect.example.test/2"}}"#)),
      .reply(SettingsServer.ok(#"{"view":\#(view(github: waiting)),"notice":"GitHub could not be checked just now. Try again later."}"#)),
      .reply(SettingsServer.ok(#"{"view":\#(view(github: stale))}"#)),
    ])
    await store.page.refresh()
    let github = try #require(store.value?.apps.last)
    #expect(await store.reconnect(github.connections[0], in: github) != nil)
    #expect(try await server.body(0) == #"{"action":"reconnect","connectionId":"g1"}"#)
    await store.check()
    #expect(store.link != nil && store.notice == "GitHub could not be checked just now. Try again later." && store.value?.isWaiting == true)
    await store.cancel(try #require(store.value?.connection("g1")))
    #expect(store.link == nil && store.value?.isWaiting == false)
    #expect(try await server.body(2) == #"{"action":"cancel","connectionId":"g1"}"#)
  }

  @Test func githubReadyConnectionExposesReauthorizeAndProviderPermissionsWithoutInventedToggles() async throws {
    let ready = connection("g1", "ready", label: "alex", identity: "alex")
    let waiting = connection("g1", "ready", label: "alex", identity: "alex", reconnecting: true)
    let payload = #"""
    {"available":true,"notice":"Bots can read from these accounts.","apps":[
      {"id":"github","name":"GitHub","permissions":{"mode":"provider_oauth","capabilities":"Read repositories and Actions workflow runs.","note":"GitHub OAuth controls scopes.","canReauthorize":true,"manageUrl":"https://github.com/settings/applications"},"connections":[\#(ready)]},
      {"id":"notion","name":"Notion","connections":[\#(connection("n1", "ready", label: "Account 1", identity: nil))]}
    ]}
    """#
    let afterStart = #"""
    {"view":{"available":true,"notice":"Bots can read from these accounts.","apps":[
      {"id":"github","name":"GitHub","permissions":{"mode":"provider_oauth","capabilities":"Read repositories and Actions workflow runs.","note":"GitHub OAuth controls scopes.","canReauthorize":true,"manageUrl":"https://github.com/settings/applications"},"connections":[\#(waiting)]},
      {"id":"notion","name":"Notion","connections":[\#(connection("n1", "ready", label: "Account 1", identity: nil))]}
    ]},"connect":{"connectionId":"g1","url":"https://connect.example.test/reauth"}}
    """#
    let (store, server) = make([payload], [.reply(SettingsServer.ok(afterStart))])
    await store.page.refresh()
    let github = try #require(store.value?.app("github"))
    let notion = try #require(store.value?.app("notion"))
    let account = try #require(github.connections.first)
    let notionAccount = try #require(notion.connections.first)
    #expect(account.isDescribed)
    #expect(github.canReconnect(account))
    #expect(github.reconnectLabel(for: account) == "Reauthorize")
    #expect(github.permissionLines(for: account) == ["Read repositories and Actions workflow runs.", "GitHub OAuth controls scopes."])
    #expect(github.manageURL?.absoluteString == "https://github.com/settings/applications")
    #expect(!notion.canReconnect(notionAccount))
    #expect(notion.permissionLines(for: notionAccount).isEmpty)
    #expect(await store.reconnect(account, in: github)?.absoluteString == "https://connect.example.test/reauth")
    #expect(try await server.body(0) == #"{"action":"reconnect","connectionId":"g1"}"#)
  }

  @Test func unsafeProviderManageUrlIsIgnored() throws {
    let payload = #"""
    {"available":true,"notice":"Notice","apps":[
      {"id":"github","name":"GitHub","permissions":{"mode":"provider_oauth","capabilities":"Caps","note":"Note","canReauthorize":true,"manageUrl":"javascript:alert(1)"},"connections":[]}
    ]}
    """#
    let value = try #require(ServiceEnvelope<AppConnections>.decode(SettingsServer.ok(payload).body))
    #expect(value.app("github")?.manageURL == nil)
  }

  @Test func servicesFilterLikeTheWeb() throws {
    let wire = SettingsServer.ok(#"""
    {"checked":"1 Dec 2026","groups":[{"id":"m","label":"Models","help":""},{"id":"v","label":"Voice","help":""}],"runsOn":[{"id":"s","label":"Server"}],
     "services":[{"id":"a","group":"m","name":"OpenAI","purpose":"Replies","receives":"Messages","accounts":"owner","allowed":false,"state":"on","dpa":{"url":"javascript:alert(1)","note":"Ask them","infoUrl":"https://example.com"},"privacy":{"url":"https://example.com/p","note":null,"infoUrl":null}},
                 {"id":"b","group":"v","name":"Deepgram","purpose":"Speech","receives":"Audio","accounts":"everyone","allowed":true,"state":"later","dpa":{"url":null,"note":"None","infoUrl":null},"privacy":{"url":null,"note":"None","infoUrl":null}}],
     "technologies":[{"name":"SQLite","what":"Database","runsOn":"s","kind":"open-source","version":"3.5","license":"Public domain","url":"https://sqlite.org"}]}
    """#)
    let value = try #require(ServiceEnvelope<OutsideServices>.decode(wire.body))
    #expect(value.services(matching: " VOICE ").map(\.label) == ["Voice"] && value.services(matching: "nothing").isEmpty)
    let first = try #require(value.services(matching: "").first?.rows.first)
    #expect(first.dpa.link == nil && first.dpa.infoLink != nil && first.usedBy == "Only the workspace owner" && first.status.label == "On for you")
    #expect(value.services(matching: "deepgram")[0].rows[0].status.label == "Can’t tell right now")
    #expect(value.technologies(matching: "open source")[0].rows[0].details == "Public domain · v3.5 · Open source")
  }

  @Test func aServerWithoutConnectionSettingsHidesThem() async {
    let server = SettingsServer(page: "/api/v1/settings/connection", pages: [SettingsServer.refusal("Operation not found.", status: 404),
      SettingsServer.ok(#"{"effectiveMode":"tailscale","origin":"https://a.example","origins":["https://a.example","https://b.example"],"workerOrigin":"https://a.example","context":"c"}"#)])
    let page = ServicePage(account: ServiceFixtures.account(server), read: ServerConnection.read, decode: ServerConnection.decode)
    await page.refresh()
    #expect(page.value?.isHidden == true && page.problem == nil)
    await page.refresh()
    #expect(page.value?.mode == "Tailscale" && page.value?.others == ["https://b.example"] && page.value?.worker == nil)
  }
}
