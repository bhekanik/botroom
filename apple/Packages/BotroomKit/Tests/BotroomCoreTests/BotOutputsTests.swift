import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotOutputsTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private let id = "0123456789abcdef0123456789abcdef"
  private static let policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'; sandbox allow-scripts"
  private final class Desk { var current = true; var ended = false }

  private func outputs(_ server: NerdServer, _ desk: Desk = Desk()) -> BotOutputs {
    BotOutputs(address: address, cookie: "secret", http: server, isCurrent: { desk.current }, onSignedOut: { desk.ended = true })
  }
  private func redirect(_ location: String) -> HTTPResult { HTTPResult(status: 302, headers: ["location": location], body: Data()) }

  @Test func aPageOpensOnItsOwnHostWithAGrantAndNoSessionCookie() async throws {
    let grant = "https://\(id).pages.example.com/_open?g=once"
    let server = NerdServer([redirect(grant)])
    #expect(await outputs(server).page(id) == .value(.shell(try #require(URL(string: grant)))))
    let request = try #require(await server.requests.first)
    #expect(request.url?.absoluteString == "https://room.example.com/api/pages/open?page=\(id)")
    #expect(request.value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=secret")
  }

  @Test(arguments: ["http://x.pages.example.com/_open?g=1", "https://x.pages.example.com/elsewhere", "https://user:pw@x.pages.example.com/_open", "https://room.example.com/b/one", "javascript:alert(1)"])
  func aPageNeverOpensAnywhereElse(location: String) async {
    #expect(await outputs(NerdServer([redirect(location)])).page(id) == .failed(BotOutputs.pageFailed))
  }

  @Test func aSignedOutOpenEndsTheSession() async {
    let desk = Desk()
    #expect(await outputs(NerdServer([redirect("/sign-in?next=x")]), desk).page(id) == .dropped)
    #expect(desk.ended)
    let refused = Desk()
    #expect(await outputs(NerdServer([ProfileFixture.unauthorized]), refused).card(chatId: "c", callId: "k", dark: true, accent: nil) == .dropped)
    #expect(refused.ended)
  }

  @Test func aReplyAfterSignOutOpensNothing() async {
    let server = NerdServer([redirect("https://\(id).pages.example.com/_open?g=1")], holdAt: 1)
    let outputs = outputs(server)
    let opening = Task { await outputs.page(id) }
    await server.waitForHold()
    outputs.endSession()
    await server.release()
    #expect(await opening.value == .dropped)
  }

  @Test func withoutAPageHostOnlyTheSealedFilesOpen() async throws {
    let token = String(repeating: "t", count: 32)
    func shell(_ frame: String) -> HTTPResult {
      HTTPResult(status: 200, headers: [:], body: Data(#"<!doctype html><script type="application/json" id="d">{"title":"Weekend","frame":"\#(frame)","scriptsOff":true}</script>"#.utf8))
    }
    let good = NerdServer([redirect("/p/\(id)/"), shell("/p/\(id)/_c/\(token)/index.html")])
    #expect(await outputs(good).page(id) == .value(.content(try #require(URL(string: "https://room.example.com/p/\(id)/_c/\(token)/index.html")), title: "Weekend", scripts: false)))
    for frame in ["/api/v1/state", "/p/\(id)/_c/../../api", "//evil.example.com/_c/\(token)/index.html"] {
      #expect(await outputs(NerdServer([redirect("/p/\(id)/"), shell(frame)])).page(id) == .failed(BotOutputs.pageFailed))
    }
    let gone = HTTPResult(status: 410, headers: [:], body: Data("<main><p>This page was deleted.</p></main>".utf8))
    #expect(await outputs(NerdServer([redirect("/p/\(id)/"), gone])).page(id) == .failed("This page was deleted."))
  }

  @Test func aCardOpensOnlyUnderItsSandboxPolicy() async throws {
    let body = Data("<p>Hello</p>".utf8)
    func card(_ policy: String?) -> NerdServer { NerdServer([HTTPResult(status: 200, headers: policy.map { ["Content-Security-Policy": $0] } ?? [:], body: body)]) }
    guard case .value(let document) = await outputs(card(Self.policy)).card(chatId: "c/1", callId: "k+1", dark: true, accent: "#112233") else { Issue.record("no card"); return }
    #expect(document.scripts && document.html == body)
    guard case .value(let still) = await outputs(card(Self.policy.replacingOccurrences(of: "script-src 'unsafe-inline'", with: "script-src 'sha256-x'"))).card(chatId: "c", callId: "k", dark: false, accent: nil) else { Issue.record("no card"); return }
    #expect(!still.scripts)
    for policy in [nil, "default-src 'none'", "default-src *; sandbox", "default-src 'none'; connect-src *; sandbox", "default-src 'none'; sandbox allow-scripts allow-same-origin"] {
      #expect(await outputs(card(policy)).card(chatId: "c", callId: "k", dark: true, accent: nil) == .failed(BotOutputs.cardFailed))
    }
    let server = card(Self.policy)
    _ = await outputs(server).card(chatId: "c/1", callId: "k+1", dark: true, accent: "#112233")
    #expect(await server.requests.first?.url?.absoluteString == "https://room.example.com/api/v1/chats/c%2F1/html-card?call=k%2B1&theme=dark&accent=%23112233")
  }

  @Test func aCardIsReadOnceASessionAndKeepsItsHeight() async throws {
    let body = Data("<p>Hello</p>".utf8)
    let server = NerdServer([HTTPResult(status: 200, headers: ["Content-Security-Policy": Self.policy], body: body), HTTPResult(status: 500, headers: [:], body: Data())])
    let outputs = outputs(server)
    let first = await outputs.card(chatId: "c", callId: "k", dark: true, accent: "#112233")
    let again = await outputs.card(chatId: "c", callId: "k", dark: true, accent: "#112233")
    #expect(first == again && again != .failed(BotOutputs.cardFailed))
    #expect(await server.requests.count == 1, "A row rebuild reuses the card it already read.")
    let key = BotOutputs.CardKey(chatId: "c", callId: "k")
    #expect(outputs.cardHeight(key) == nil)
    outputs.remember(height: 320, for: key)
    #expect(outputs.cardHeight(key) == 320 && outputs.cardHeight(BotOutputs.CardKey(chatId: "c", callId: "other")) == nil)
    outputs.endSession()
    #expect(outputs.cardHeight(key) == nil)
  }

  @Test func aFileKeepsASafeNameAndIsRemovedWithTheSession() async throws {
    let server = NerdServer([HTTPResult(status: 200, headers: [:], body: Data("hi".utf8)), ProfileFixture.error(404, "Resource not found.")])
    let outputs = outputs(server)
    #expect(await outputs.file("a", named: "../.secret/x.md") == .value(OpenedFile(name: "-.secret-x.md", data: Data("hi".utf8))))
    #expect(await server.requests.first?.url?.absoluteString == "https://room.example.com/api/v1/resources/artifact:a/content")
    let url = try outputs.write(OpenedFile(name: "a.md", data: Data("hi".utf8)))
    #expect(FileManager.default.fileExists(atPath: url.path))
    #expect(await outputs.file("b", named: "b") == .failed("Resource not found."))
    outputs.endSession()
    #expect(!FileManager.default.fileExists(atPath: url.path))
  }

  @Test func sealedRulesHoldAPageInsideItsHost() throws {
    let app = try #require(URL(string: "https://room.example.com")), start = try #require(URL(string: "https://x.pages.example.com/_open?g=1"))
    let rules = SealedRules(kind: .shell(start), app: app)
    func verdict(_ url: String, main: Bool = true, link: Bool = false) -> SealedRules.Verdict { rules.decide(.init(url: URL(string: url)!, mainFrame: main, link: link)) }
    #expect(verdict("https://x.pages.example.com/") == .allow && verdict("https://x.pages.example.com/_c/t/index.html", main: false) == .allow)
    #expect(verdict("https://x.pages.example.com/_c/t/index.html") == .deny && verdict("https://x.pages.example.com/_a/delete", main: false) == .deny)
    #expect(verdict("https://room.example.com/api/v1/state") == .deny && verdict("https://room.example.com/api/v1/state", main: false) == .deny)
    #expect(verdict("https://y.pages.example.com/_c/t/index.html", main: false) == .deny && verdict("https://x.pages.example.com:8443/") == .deny)
    #expect(verdict("http://x.pages.example.com/") == .deny && verdict("file:///etc/hosts") == .deny && verdict("javascript:1", link: true) == .deny)
    #expect(verdict("https://room.example.com/api/pages/open?page=x") == .reopen)
    #expect(verdict("https://other.example.com/a", link: true) == .outside(try #require(URL(string: "https://other.example.com/a"))))
    #expect(rules.newWindow(try #require(URL(string: "https://other.example.com/")), fromMainFrame: false) == .deny)
    #expect(rules.accepts(policy: nil))
  }

  @Test func sealedRulesLetACardGoNowhere() throws {
    let app = try #require(URL(string: "https://room.example.com"))
    let rules = SealedRules(kind: .document, app: app)
    #expect(rules.decide(.init(url: SealedDocument.address, mainFrame: true, link: false)) == .allow)
    for url in ["https://room.example.com/", "https://other.example.com/?secret=1", "about:blank", "data:text/html,x"] {
      #expect(rules.decide(.init(url: try #require(URL(string: url)), mainFrame: true, link: false)) == .deny)
      #expect(rules.decide(.init(url: try #require(URL(string: url)), mainFrame: false, link: true)) == .deny)
    }
    let content = SealedRules(kind: .content(try #require(URL(string: "https://room.example.com/p/i/_c/t/index.html"))), app: app)
    #expect(!content.accepts(policy: nil) && !content.accepts(policy: "default-src 'none'") && content.accepts(policy: "connect-src 'none'; sandbox"))
    #expect(content.decide(.init(url: try #require(URL(string: "https://room.example.com/api/v1/state")), mainFrame: true, link: false)) == .deny)
  }

  @Test func aPageRowFindsItsPageFromItsRecordOrItsLink() {
    func row(_ link: String, _ page: String? = nil) -> String? { TranscriptOutput(kind: .page, title: "W", callId: "c", link: URL(string: link), pageId: page).page }
    #expect(row("https://pages.example.com/p/plan", id) == id)
    #expect(row("https://\(id).pages.example.com/") == id && row("https://room.example.com/p/\(id)/") == id)
    #expect(row("https://pages.example.com/p/plan") == nil)
  }
}
