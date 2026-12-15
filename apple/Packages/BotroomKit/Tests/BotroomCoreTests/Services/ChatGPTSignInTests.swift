import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ChatGPTSignInTests {
  private let fixtures = ServiceFixtures.self
  private let link = URL(string: "https://auth.openai.com/api/accounts/authorize?client_id=app&state=st1")!
  private static let target = "/auth/callback?code=c-FIXTURE&state=st1&client_id=app"

  private func store(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = []) async -> (ChatGPTStore, SettingsServer) {
    let server = SettingsServer(page: "/api/v1/providers/subscription", pages: pages, posts: posts)
    let store = ChatGPTStore(fixtures.account(server))
    await store.page.refresh()
    return (store, server)
  }

  @Test func theStatusUsesTheWebsWords() async {
    let (store, _) = await store([fixtures.signIn(flow: fixtures.flow("f1", "pending"))])
    #expect(store.value?.status == "Waiting for you to finish signing in on OpenAI." && store.value?.flow?.link?.host() == "auth.openai.com")
    let (bad, _) = await self.store([fixtures.signIn(flow: fixtures.flow("f1", "pending", url: "javascript:alert(1)"))])
    #expect(bad.value?.flow?.link == nil)
    let (done, _) = await self.store([fixtures.signIn(connected: true)])
    #expect(done.value?.status == "Connected. Your bots use your own ChatGPT subscription." && done.value?.tone == .online)
  }

  @Test func aLostStartIsReadBackByItsNewFlow() async {
    let (store, server) = await store([fixtures.signIn(flow: fixtures.flow("f0", "cancelled")), fixtures.signIn(flow: fixtures.flow("f1", "pending"))], [.lost])
    #expect(await store.start())
    #expect(store.value?.flow?.id == "f1")
    #expect(await server.sent.map { $0.url?.path } == ["/api/v1/providers/subscription/flows"])
  }

  @Test func cancelAndSignOutAreReadBack() async throws {
    let (store, _) = await store([fixtures.signIn(flow: fixtures.flow("f1", "pending")), fixtures.signIn(flow: fixtures.flow("f1", "cancelled"))], [.lost])
    #expect(await store.cancel(try #require(store.value?.flow)))
    let (signedIn, _) = await self.store([fixtures.signIn(connected: true), fixtures.signIn()], [.lost])
    #expect(await signedIn.signOut())
  }

  @Test func theCallbackGoesOnceToTheFlowThatAskedAndIsNotKept() async throws {
    let callback = try #require(SignInCallback(request: "GET \(Self.target) HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", link: link))
    let (store, server) = await store([fixtures.signIn(flow: fixtures.flow("f1", "pending")), fixtures.signIn(connected: true, flow: fixtures.flow("f1", "completed", prompt: nil))],
                                      [.reply(SettingsServer.ok(#"{"submitted":true}"#))])
    await store.finish(callback.secret, flowId: "f1")
    #expect(store.value?.connected == true && !fixtures.words(store).contains("c-FIXTURE"))
    #expect(await server.sent.map { $0.url?.path } == ["/api/v1/providers/subscription/flows/f1/respond"])
    #expect(try await server.body(0) == #"{"promptId":"p1","value":"http://127.0.0.1:1455\#(Self.target)"}"#)
  }

  @Test func aCallbackForAnotherFlowIsNotSent() async throws {
    let (store, server) = await store([fixtures.signIn(flow: fixtures.flow("f2", "pending"))])
    await store.finish(SecretText("http://127.0.0.1:1455\(Self.target)"), flowId: "f1")
    #expect(await server.sent.isEmpty)
  }

  @Test func onlyTheExpectedCallbackIsAccepted() {
    func accepts(_ line: String, _ link: URL? = nil) -> Bool { SignInCallback(request: line + "\r\n\r\n", link: link ?? self.link) != nil }
    #expect(accepts("GET \(Self.target) HTTP/1.1"))
    #expect(!accepts("POST \(Self.target) HTTP/1.1"))
    #expect(!accepts("GET /auth/callback?code=c&state=other&client_id=app HTTP/1.1"))
    #expect(!accepts("GET /auth/callback?code=c&state=st1&state=st1&client_id=app HTTP/1.1"))
    #expect(!accepts("GET /auth/callback?code=&state=st1&client_id=app HTTP/1.1"))
    #expect(!accepts("GET /auth/callback?code=c&state=st1 HTTP/1.1"))
    #expect(!accepts("GET /other?code=c&state=st1&client_id=app HTTP/1.1"))
    #expect(!accepts("GET http://evil.example\(Self.target) HTTP/1.1"))
    #expect(!accepts("GET \(Self.target) HTTP/1.1", URL(string: "https://auth.openai.com/api/accounts/authorize")!))
    #expect(!accepts("GET /auth/callback?code=\(String(repeating: "c", count: 9000))&state=st1&client_id=app HTTP/1.1"))
  }

  @Test func theListenerTakesOneCallbackOnThisDeviceAndThenStops() async throws {
    let port = UInt16.random(in: 36_200..<36_900)
    let found = AsyncStream.makeStream(of: SignInCallback.self)
    let listener = SignInCallbackListener(link: link, port: port) { found.continuation.yield($0) }
    listener.start()
    defer { listener.stop() }
    let session = URLSession(configuration: .ephemeral)
    var refused: Int?
    for _ in 0..<50 where refused == nil {
      refused = try? await (session.data(from: URL(string: "http://127.0.0.1:\(port)/favicon.ico")!).1 as? HTTPURLResponse)?.statusCode
      if refused == nil { try await Task.sleep(for: .milliseconds(50)) }
    }
    #expect(refused == 404)
    let (page, reply) = try await session.data(from: URL(string: "http://127.0.0.1:\(port)\(Self.target)")!)
    #expect((reply as? HTTPURLResponse)?.statusCode == 200 && String(decoding: page, as: UTF8.self).contains("You can go back to Botroom."))
    #expect(!String(decoding: page, as: UTF8.self).contains("FIXTURE"))
    var iterator = found.stream.makeAsyncIterator()
    #expect(await iterator.next()?.target == Self.target)
    await #expect(throws: (any Error).self) { _ = try await session.data(from: URL(string: "http://127.0.0.1:\(port)\(Self.target)")!) }
  }
}
