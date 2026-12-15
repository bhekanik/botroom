import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct NewBotStoreTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private let face = FaceRecord(body: "star", color: "green", eyes: "round", eyeScale: 1)
  private static let garden = #"{"id":"g","name":"Garden","access":{"mine":true,"owner":"Me","sharedWith":[]}}"#
  private static let created = ProfileFixture.ok(#"{"id":"g","name":"Garden","face":{"v":1,"body":"star","color":"green","eyes":"round","eyeScale":1},"faceCustom":true,"owned":true,"provider":"openai","model":"gpt-5.5","created":"2026-12-01","instructions":"","formerNames":[]}"#)

  private func store(_ server: NerdServer, signedOut: @escaping @MainActor () -> Void = {}) -> NewBotStore {
    NewBotStore(address: address, cookie: "fixture", http: server, isCurrent: { true }, onSignedOut: signedOut)
  }

  @Test func createSendsTheNameTheModelAndTheFaceItPreviewed() async throws {
    let server = NerdServer([ProfileFixture().reply, Self.created, ProfileFixture(extraBots: Self.garden).reply])
    let store = store(server)
    await store.open()
    #expect(store.canCreate && store.value?.canFace == true && store.value?.choice.model?.name == "GPT-5.5")
    #expect(await store.create(name: "  Garden ", instructions: "Waters plants.", face: face) == .created("g"))
    let body = try await server.posted(1)
    #expect(body["name"] as? String == "Garden" && body["instructions"] as? String == "Waters plants." && body["model"] as? String == "gpt-5.5")
    #expect(body["face"] as? NSDictionary == ["v": 1, "body": "star", "color": "green", "eyes": "round", "eyeScale": 1])
  }

  @Test func aLostReplyFindsTheNewBotAndNeverMakesASecond() async {
    let server = NerdServer([ProfileFixture().reply, ScriptedTranscripts.missing, ProfileFixture(extraBots: Self.garden).reply])
    let store = store(server)
    await store.open()
    #expect(await store.create(name: "Garden", instructions: "", face: face) == .created("g"))
    #expect(await server.posts == ["/api/v1/bots"])
  }

  @Test func aTakenNameShowsTheServersWordsAndOpensNothing() async {
    let words = "A bot named Garden already exists."
    let server = NerdServer([ProfileFixture().reply, ProfileFixture.error(400, words), ProfileFixture(extraBots: Self.garden).reply])
    let store = store(server)
    await store.open()
    #expect(await store.create(name: "Garden", instructions: "", face: face) == .refused(words))
    #expect(store.problem == words && !store.unconfirmed && store.canCreate)
  }

  @Test func anUnreadableResultHoldsCreateUntilACheckFindsTheBot() async {
    let server = NerdServer([ProfileFixture().reply, ScriptedTranscripts.missing, ScriptedTranscripts.missing, ProfileFixture(extraBots: Self.garden).reply])
    let store = store(server)
    await store.open()
    #expect(await store.create(name: "Garden", instructions: "", face: face) == .unconfirmed)
    #expect(store.unconfirmed && !store.canCreate)
    #expect(await store.create(name: "Garden", instructions: "", face: face) == .dropped)
    #expect(await store.open() == "g")
    #expect(!store.unconfirmed)
    #expect(await server.posts.count == 1)
  }

  @Test func aSignOutEndsTheCreate() async {
    var ended = false
    let store = store(NerdServer([ProfileFixture().reply, ProfileFixture.unauthorized])) { ended = true }
    await store.open()
    #expect(await store.create(name: "Garden", instructions: "", face: face) == .dropped)
    #expect(ended && store.problem == nil)
  }

  @Test func theModelFollowsTheWebsOrder() throws {
    func choice(_ models: String, gone: Bool = false, elsewhere: String? = nil, preferred: String? = nil) throws -> NewBotSnapshot.Choice {
      let body = #"""
      {"data":{"bots":[],"viewer":{"owner":true},"models":[\#(models)],\#(preferred.map { #""preferred":{"provider":"openai","id":"\#($0)","name":"\#($0)"},"# } ?? "")
       "modelSettings":{"jobs":{"new_bot":{"chosen":null,"unavailable":\#(gone),"elsewhere":\#(elsewhere.map { "\"\($0)\"" } ?? "null"),"revision":0}}}}}
      """#
      return try #require(NewBotSnapshot.decode(Data(body.utf8))).choice
    }
    let old = #"{"provider":"openai","id":"old","visible":false}"#, fast = #"{"provider":"openai","id":"fast"}"#
    let locked = #"{"provider":"openai","id":"locked","needsSignIn":true}"#, paid = #"{"provider":"openrouter","id":"paid","name":"Paid","payPerUse":true}"#
    let custom = #"{"provider":"custom:local","id":"qwen3:8b","name":"qwen3:8b","payPerUse":false,"custom":true}"#
    #expect(try choice("\(old),\(fast)").model?.ref.model == "fast")
    #expect(try choice("\(old),\(fast)", preferred: "old").model?.ref.model == "old")
    #expect(try choice("\(locked),\(paid)") == .init(model: .init(ref: ModelRef(provider: "openrouter", model: "paid"), name: "Paid"), defaultGone: false, ownModel: true))
    #expect(try choice(custom) == .init(model: .init(ref: ModelRef(provider: "custom:local", model: "qwen3:8b"), name: "qwen3:8b"), defaultGone: false, ownModel: false))
    #expect(try choice(locked).model == nil)
    #expect(try choice(fast, gone: true) == .init(model: nil, defaultGone: true, ownModel: false))
    #expect(try choice(locked, gone: true, elsewhere: "route", preferred: "locked").model?.ref.model == "locked")
  }
}
