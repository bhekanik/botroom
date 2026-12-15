import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ProviderListTests {
  private let fixtures = ServiceFixtures.self

  private func openRouter(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = []) async -> (OpenRouterStore, SettingsServer) {
    let server = SettingsServer(page: "/api/v1/providers/openrouter", pages: pages, posts: posts)
    let store = OpenRouterStore(fixtures.account(server))
    await store.page.refresh()
    return (store, server)
  }

  private func custom(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = []) async -> (CustomProvidersStore, SettingsServer) {
    let server = SettingsServer(page: "/api/v1/providers/custom", pages: pages, posts: posts)
    let store = CustomProvidersStore(fixtures.account(server))
    await store.page.refresh()
    return (store, server)
  }

  @Test func openRouterRowsUseTheWebsWords() async throws {
    let (store, _) = await openRouter([fixtures.openRouter(last4: "71x9")])
    let value = try #require(store.value)
    #expect(value.shownRows == [PickerRow(id: "a/one", label: "One", help: "Fast · Lab A · Intelligence 50 · 100 tok/s · $0.30 in · $2.50 out per 1M tokens", on: true)])
    #expect(value.moreRows(includeHidden: false).isEmpty)
    #expect(value.moreRows(includeHidden: true) == [PickerRow(id: "b/two", label: "Two", help: "Lab B", on: false)])
    #expect(value.rankingHelp == "The newest of each curated family until measured data is available.")
    #expect(PickerRow.found(value.shownRows, search: "lab ONE").count == 1 && PickerRow.found(value.shownRows, search: "two").isEmpty)
  }

  @Test func aModelChangesOnceAndALostReplyIsReadBack() async throws {
    let (store, server) = await openRouter([fixtures.openRouter(last4: "71x9"), fixtures.openRouter(last4: "71x9", on: false)], [.lost])
    #expect(await !store.show("a/one", true))
    #expect(await store.show("a/one", false))
    #expect(store.value?.isOn("a/one") == false)
    #expect(await server.sent.count == 1)
    #expect(try await server.body(0) == #"{"enabled":false,"id":"a/one"}"#)
  }

  @Test func rankingSendsItsRevisionAndCanBeUndone() async throws {
    let saved = SettingsServer.ok(#"{"revision":9}"#)
    let (store, server) = await openRouter([fixtures.openRouter(), fixtures.openRouter(mode: "curated", revision: 9), fixtures.openRouter(mode: "measured", revision: 10)], [.reply(saved), .reply(SettingsServer.ok(#"{"revision":10}"#))])
    #expect(await store.rank(measured: false))
    #expect(store.undo?.words == "Using the curated families" && store.value?.rankings?.measured == false)
    #expect(await store.undoRanking())
    #expect(store.undo == nil && store.value?.rankings?.measured == true)
    #expect(try await server.body(0) == #"{"expectedRevision":4,"value":"curated"}"#)
    #expect(try await server.body(1) == #"{"expectedRevision":9,"id":9}"#)
  }

  @Test func aStaleRankingIsRefusedAndReadAgain() async {
    let stale = SettingsServer.refusal("A newer edit exists; reopen Settings to load it.", status: 409)
    let (store, server) = await openRouter([fixtures.openRouter(), fixtures.openRouter(mode: "curated", revision: 8)], [.reply(stale)])
    #expect(await !store.rank(measured: false))
    #expect(store.page.error(for: OpenRouterStore.Key.ranking) == "A newer edit exists; reopen Settings to load it.")
    #expect(store.undo == nil && store.value?.rankings?.revision == 8)
    #expect(await server.sent.count == 1)
  }

  @Test func aNewProviderIsFoundByItsNameAfterALostReply() async throws {
    let (store, server) = await custom([fixtures.custom([("custom-1", "Home")]), fixtures.custom([("custom-1", "Home"), ("custom-2", "gateway")])], [.lost])
    var draft = CustomProviderDraft(.compatible)
    draft.name = " Gateway "
    draft.address = " https://ai.example.com/v1 "
    #expect(!draft.isReady(hasKey: false) && draft.isReady(hasKey: true))
    #expect(await store.create(draft, key: SecretText(ServiceFixtures.key)))
    #expect(store.value?.provider("custom-2") != nil)
    #expect(await server.sent.count == 1)
    #expect(try await server.body(0) == #"{"baseUrl":"https://ai.example.com/v1","filter":"","key":"\#(ServiceFixtures.key)","name":"Gateway","reachVia":""}"#)
    #expect(!fixtures.words(store).contains("FIXTURE"))
  }

  @Test func aProviderWithTheSameNameFromBeforeIsNotTakenForTheNewOne() async {
    let (store, _) = await custom([fixtures.custom([("custom-1", "Home")])], [.lost])
    var draft = CustomProviderDraft(.compatible)
    draft.name = "home"
    draft.address = "https://ai.example.com/v1"
    #expect(await !store.create(draft, key: SecretText("k")))
    #expect(store.page.error(for: CustomProvidersStore.Key.create) == ServicePage<CustomProviders>.unconfirmed)
  }

  @Test func ollamaSendsItsOwnAddressAndNoTypedKey() async throws {
    let (store, server) = await custom([fixtures.custom([])], [.reply(SettingsServer.ok("{}"))])
    var draft = CustomProviderDraft(.ollama)
    draft.address = "https://ollama.example.com/v1//"
    #expect(draft.baseURL == "https://ollama.example.com/v1")
    draft.address = "https://ollama.example.com/"
    draft.filter = "ignored"
    draft.models = "one, two three"
    #expect(draft.isReady(hasKey: false))
    _ = await store.create(draft, key: SecretText("typed"))
    #expect(try await server.body(0) == #"{"baseUrl":"https://ollama.example.com/v1","filter":"","key":"ollama","models":["one","two","three"],"name":"Ollama","reachVia":""}"#)
  }

  @Test func aTestSaysWhatItReachedAndSavesNothing() async {
    let tested = SettingsServer.ok(#"{"count":4,"models":["a","b","c","d"],"url":"https://ai.example.com/v1/models"}"#)
    let (store, server) = await custom([fixtures.custom([])], [.reply(tested), .reply(SettingsServer.refusal("It didn’t accept that key."))])
    var draft = CustomProviderDraft(.compatible)
    draft.name = "x"
    draft.address = "https://ai.example.com/v1"
    #expect(await store.test(draft, key: SecretText("k")) == .reached("Reached https://ai.example.com/v1/models. It lists 4 models, like a, b, c."))
    #expect(await store.test(draft, key: SecretText("k")) == .failed("It didn’t accept that key."))
    #expect(await server.sent.allSatisfy { $0.url?.path == "/api/v1/providers/custom/test" })
    #expect(store.value?.providers.isEmpty == true && store.page.problem == nil)
  }

  @Test func providerChangesAreReadBack() async throws {
    let rows = [("custom-1", "Home")]
    let (store, server) = await custom([fixtures.custom(rows), fixtures.custom(rows, fetched: 2), fixtures.custom(rows, filter: #""m1","x/*""#), fixtures.custom(rows, models: #"{"id":"m1","enabled":false}"#), fixtures.custom([])],
                                       [.lost, .lost, .lost, .lost])
    #expect(await store.testConnection("custom-1"))
    #expect(await store.setFilter("custom-1", "m1, x/*"))
    #expect(await store.show("custom-1", "m1", false))
    #expect(await store.remove("custom-1"))
    #expect(await server.sent.map { $0.url?.path } == ["refresh", "filter", "models/enabled", "remove"].map { "/api/v1/providers/custom/custom-1/\($0)" })
    #expect(try await server.body(2) == #"{"enabled":false,"model":"m1"}"#)
  }

  @Test func aModelAddedByHandMustBeNew() async {
    let rows = [("custom-1", "Home")]
    let (store, _) = await custom([fixtures.custom(rows), fixtures.custom(rows)], [.lost])
    #expect(await !store.addModel("custom-1", "m1"))
  }
}
