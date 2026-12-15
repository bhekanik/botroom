import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct HouseholdSharingTests {
  private func decode<Value: Decodable>(_ json: String) -> Value? { try? JSONDecoder().decode(Value.self, from: Data(json.utf8)) }

  @Test func rowsFollowTheWebsOrderWordsAndRules() throws {
    let chatGPT: ChatGPTSignIn? = decode(#"{"connected":true,"expired":false,"usingHouseholdSignIn":false,"flow":null,"householdCanUse":true}"#)
    let custom = CustomProviders.decode(ServiceFixtures.custom([(id: "mine-1", name: "Lab box")]).body)
    let search = ServiceEnvelope<WebSearchSettings>.decode(Data(String(decoding: ServiceFixtures.search(last4: "abcd").body, as: UTF8.self)
      .replacingOccurrences(of: #""usingHouseholdKey":false"#, with: #""usingHouseholdKey":false,"householdCanUse":false"#).utf8))
    let rows = HouseholdKey.rows(chatGPT: try #require(chatGPT), openRouter: nil, custom: custom?.providers ?? [], search: try #require(search), voice: nil, jobSearch: true)
    #expect(rows.map(\.id) == ["chatgpt", "tavily", "firecrawl"], "A custom provider without householdCanUse is not listed.")
    #expect(rows.map(\.label) == ["ChatGPT sign-in", "Tavily key", "Firecrawl key"])
    #expect(rows.map(\.shared) == [true, false, true])
    #expect(rows[0].help == "Models on your ChatGPT plan. Switch it off and your household is asked to set up their own.")
    let signedOut: ChatGPTSignIn? = decode(#"{"connected":false,"expired":false,"usingHouseholdSignIn":false,"flow":null,"householdCanUse":true}"#)
    #expect(HouseholdKey.rows(chatGPT: signedOut, openRouter: nil, custom: [], search: nil, voice: nil, jobSearch: nil).isEmpty)
  }

  private func send(_ post: SettingsServer.Post, landed: Bool?) async -> (HouseholdSharingStore, SettingsServer) {
    let server = SettingsServer(page: "/none", pages: [], posts: [post])
    let store = HouseholdSharingStore(ServiceFixtures.account(server))
    await store.send(service: "openrouter", enabled: false) { landed }
    return (store, server)
  }

  @Test func switchingOffSendsTheServiceAndConfirmsTheReply() async throws {
    let (store, server) = await send(.reply(SettingsServer.ok(#"{"service":"openrouter","enabled":false}"#)), landed: true)
    #expect(await server.sent.first?.url?.path == "/api/v1/household/sharing")
    #expect(try await server.body(0) == #"{"enabled":false,"service":"openrouter"}"#)
    #expect(store.problems.isEmpty && store.pending.isEmpty)
  }

  @Test func aRefusalAndALostReplyAreShown() async {
    let (refused, _) = await send(.reply(SettingsServer.refusal("Only the workspace owner can share their keys with the household.", status: 403)), landed: false)
    #expect(refused.problems["openrouter"] == "Only the workspace owner can share their keys with the household.")
    let (landed, _) = await send(.lost, landed: true)
    #expect(landed.problems.isEmpty)
    let (lost, _) = await send(.lost, landed: false)
    #expect(lost.problems["openrouter"] != nil && lost.pending.isEmpty)
  }
}
