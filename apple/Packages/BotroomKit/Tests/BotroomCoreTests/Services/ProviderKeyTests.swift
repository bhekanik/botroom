import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ProviderKeyTests {
  private let fixtures = ServiceFixtures.self
  private var key: SecretText { SecretText("  \(ServiceFixtures.key)\n") }

  private func openRouter(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = [], holds: Bool = false, signedOut: @escaping @MainActor () -> Void = {}) async -> (OpenRouterStore, SettingsServer) {
    let server = SettingsServer(page: "/api/v1/providers/openrouter", pages: pages, posts: posts, holdsPosts: holds)
    let store = OpenRouterStore(fixtures.account(server, signedOut: signedOut))
    await store.page.refresh()
    return (store, server)
  }

  @Test func aKeyLeavesInOneRequestBodyAndStaysNowhere() async throws {
    let (store, server) = await openRouter([fixtures.openRouter()], [.reply(fixtures.openRouter(last4: "71x9"))])
    let entry = SecretEntry()
    entry["key"] = ServiceFixtures.key
    #expect(!fixtures.words(entry).contains("FIXTURE"))
    #expect(await store.save(entry.take("key")))
    #expect(entry.isEmpty && store.value?.status == "Key ending 71x9. Only your requests use it.")
    let requests = await server.requests
    #expect(requests.filter { String(decoding: $0.httpBody ?? Data(), as: UTF8.self).contains(ServiceFixtures.key) }.count == 1)
    #expect(try await server.body(0) == #"{"key":"\#(ServiceFixtures.key)"}"#)
    for request in requests {
      #expect(request.url?.absoluteString.contains("FIXTURE") == false)
      #expect(request.allHTTPHeaderFields?.values.contains { $0.contains("FIXTURE") } == false)
    }
    #expect(!fixtures.words(store).contains("FIXTURE"))
    #expect(!fixtures.words(key).contains("FIXTURE"))
  }

  @Test func theFieldIsEmptyBeforeTheReplyAndTheStoreNeverHoldsTheKey() async {
    let (store, server) = await openRouter([fixtures.openRouter()], [.reply(fixtures.openRouter(last4: "71x9"))], holds: true)
    let entry = SecretEntry()
    entry["key"] = ServiceFixtures.key
    let save = Task { await store.save(entry.take("key")) }
    await server.waitForHold()
    #expect(entry.isEmpty && store.page.pending == OpenRouterStore.Key.save && !fixtures.words(store).contains("FIXTURE"))
    await server.release()
    #expect(await save.value && store.page.pending == nil)
  }

  @Test func aLostReplyIsReadBackAndNeverSentTwice() async {
    let (store, server) = await openRouter([fixtures.openRouter(), fixtures.openRouter(last4: "71x9")], [.lost])
    var told = 0
    store.page.didChange = { told += 1 }
    #expect(await store.save(key))
    #expect(store.page.problem == nil && store.value?.connected == true && told == 1)
    #expect(await server.sent.count == 1)
  }

  @Test func aLostReplyThatDidNotLandAsksAndSettlesWhenItLands() async {
    let (store, server) = await openRouter([fixtures.openRouter(), fixtures.openRouter(), fixtures.openRouter(last4: "71x9")], [.lost])
    #expect(await !store.save(key))
    #expect(store.page.error(for: OpenRouterStore.Key.save) == ServicePage<OpenRouterSettings>.unconfirmed && store.page.landedLate == nil)
    await store.page.refresh()
    #expect(store.page.landedLate == OpenRouterStore.Key.save && store.page.problem == nil)
    #expect(await server.sent.count == 1)
  }

  @Test func tregKeyCanBePausedAndRemovedWithoutChangingTavily() async throws {
    let off = fixtures.search(last4: "1234")
    let on = fixtures.search(last4: "1234", treg: true)
    let paused = fixtures.search(last4: "1234", treg: false)
    let server = SettingsServer(page: "/api/v1/web-search", pages: [off], posts: [.reply(on), .reply(paused), .reply(off)])
    let store = WebSearchStore(fixtures.account(server))
    await store.page.refresh()
    #expect(await store.saveTreg(key))
    #expect(try await server.body(0) == #"{"key":"\#(ServiceFixtures.key)","provider":"treg"}"#)
    #expect(await store.toggleTreg(false))
    #expect(try await server.body(1) == #"{"enabled":false,"provider":"treg"}"#)
    #expect(store.value?.treg?.enabled == false)
    #expect(store.value?.treg?.connected == true)
    #expect(await store.removeTreg())
    #expect(try await server.body(2) == #"{"provider":"treg"}"#)
    #expect(store.value?.last4 == "1234")
  }

  @Test func aReplacedKeyIsToldApartByItsTimeEvenWithTheSameEnding() async {
    let same = await openRouter([fixtures.openRouter(last4: "71x9", updated: 5), fixtures.openRouter(last4: "71x9", updated: 5)], [.lost])
    #expect(await !same.0.save(key))
    let newer = await openRouter([fixtures.openRouter(last4: "71x9", updated: 5), fixtures.openRouter(last4: "71x9", updated: 6)], [.lost])
    #expect(await newer.0.save(key))
  }

  @Test func aRefusalShowsTheServersWordsAndIsNeverReadAsSaved() async {
    let refusal = SettingsServer.refusal("OpenRouter didn’t accept that key.")
    let (store, server) = await openRouter([fixtures.openRouter(), fixtures.openRouter(last4: "71x9")], [.reply(refusal)])
    #expect(await !store.save(key))
    #expect(store.page.error(for: OpenRouterStore.Key.save) == "OpenRouter didn’t accept that key.")
    await store.page.refresh()
    #expect(store.page.landedLate == nil)
    #expect(await server.sent.count == 1)
  }

  @Test func anUnreachableProviderShowsTheServersWords() async {
    let (store, _) = await openRouter([fixtures.openRouter()], [.reply(SettingsServer.refusal("Couldn’t reach OpenRouter to check the key. Nothing was saved. Try again.", status: 502))])
    #expect(await !store.save(key))
    #expect(store.page.error(for: OpenRouterStore.Key.save) == "Couldn’t reach OpenRouter to check the key. Nothing was saved. Try again.")
  }

  @Test func signingOutEndsTheChangeAndALateReplyChangesNothing() async {
    var ended = 0
    let (store, _) = await openRouter([fixtures.openRouter()], [.reply(SettingsServer.unauthorized)], signedOut: { ended += 1 })
    #expect(await !store.save(key))
    #expect(ended == 1)

    let (late, server) = await openRouter([fixtures.openRouter()], [.reply(fixtures.openRouter(last4: "71x9"))], holds: true, signedOut: { ended += 1 })
    let save = Task { await late.save(key) }
    await server.waitForHold()
    late.suspend()
    await server.release()
    #expect(await !save.value && late.value?.connected == false && !late.page.canChange && ended == 1)
    #expect(await !late.remove())
    #expect(await server.sent.count == 1)
  }

  @Test func leavingTheAppDuringASaveReadsItBackOnReturn() async {
    let (store, server) = await openRouter([fixtures.openRouter(), fixtures.openRouter(last4: "71x9")], [.reply(fixtures.openRouter(last4: "71x9"))], holds: true)
    let save = Task { await store.save(key) }
    await server.waitForHold()
    store.suspend()
    #expect(store.page.error(for: OpenRouterStore.Key.save) == ServicePage<OpenRouterSettings>.unconfirmed)
    await server.release()
    #expect(await !save.value)
    store.page.activate()
    await store.page.refresh()
    #expect(store.page.landedLate == OpenRouterStore.Key.save && store.page.problem == nil)
    #expect(await server.sent.count == 1)
  }

  @Test func removingAKeyIsReadBackToo() async {
    let (store, server) = await openRouter([fixtures.openRouter(last4: "71x9"), fixtures.openRouter()], [.lost])
    #expect(await store.remove())
    #expect(store.value?.connected == false)
    #expect(await server.sent.map { $0.url?.path } == ["/api/v1/providers/openrouter/key/remove"])
  }

  @Test func eachServiceSendsItsOwnBodyAndReadsALostReplyBack() async throws {
    let search = SettingsServer(page: "/api/v1/web-search", pages: [fixtures.search(), fixtures.search(last4: "71x9")], posts: [.lost])
    let web = WebSearchStore(fixtures.account(search))
    await web.page.refresh()
    #expect(web.value?.setup.link == nil)
    #expect(await web.save(key))
    #expect(try await search.body(0) == #"{"key":"\#(ServiceFixtures.key)","provider":"tavily"}"#)

    let house = SettingsServer(page: "/api/v1/home-assistant", pages: [fixtures.home(url: "https://old.example.com", last4: "71x9"), fixtures.home(url: "https://home.example.com", last4: "71x9")], posts: [.lost])
    let home = HomeAssistantStore(fixtures.account(house))
    await home.page.refresh()
    #expect(await home.connect("https://home.example.com/", token: key))
    #expect(try await house.body(0) == #"{"token":"\#(ServiceFixtures.key)","url":"https://home.example.com/"}"#)

    let vault = SettingsServer(page: "/api/v1/vault", pages: [fixtures.vault(), fixtures.vault(updated: 3)], posts: [.lost, .reply(fixtures.vault(updated: 4))])
    let jobs = JobSearchStore(fixtures.account(vault))
    await jobs.page.refresh()
    #expect(await jobs.save(key))
    #expect(try await vault.body(0) == #"{"allBots":true,"botIds":[],"label":"Firecrawl API key","name":"firecrawl_api_key","purpose":"Search roles, hiring contacts and public context","use":{"commands":[],"hosts":["api.firecrawl.dev"]},"values":{"value":"\#(ServiceFixtures.key)"}}"#)
    #expect(await jobs.save(key))
    #expect(try await vault.body(1) == #"{"values":{"value":"\#(ServiceFixtures.key)"}}"#)
    #expect(await vault.sent.map { $0.url?.path } == ["/api/v1/vault/secrets", "/api/v1/vault/secrets/firecrawl_api_key/replace"])
  }

  @Test func aReplacedKeyWithTheSameEndingAndNoTimeStaysUnconfirmed() async {
    let server = SettingsServer(page: "/api/v1/web-search", pages: [fixtures.search(last4: "71x9")], posts: [.lost])
    let store = WebSearchStore(fixtures.account(server))
    await store.page.refresh()
    #expect(await !store.save(key))
    #expect(store.page.error(for: WebSearchStore.Key.save) == ServicePage<WebSearchSettings>.unconfirmed)
  }
}
