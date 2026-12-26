import Foundation
import Testing
@testable import BotroomCore

@MainActor struct LiveScreenTests {
  private static func cloud(_ jobs: String) -> CloudComputer? {
    CloudComputer(try! JSONSerialization.jsonObject(with: Data(#"{"enabled":true,"jobs":[\#(jobs)],"computers":[]}"#.utf8)), botId: "b")
  }

  private static func job(_ id: String, owner: Bool, state: String = "leased", view: Bool = true, held: Bool = false, needsYou: Bool = false) -> String {
    #"{"id":"\#(id)","owner":\#(owner),"state":"\#(state)","view":\#(view),"heldByYou":\#(held),"needsYou":\#(needsYou)}"#
  }

  @Test func theLiveScreenFollowsTheWebsRules() throws {
    let watching = try #require(Self.cloud(Self.job("bot", owner: false))?.live)
    #expect(watching == LiveTarget(jobId: "bot", mode: .watch, owner: false, needsYou: false))
    #expect(watching.label(botName: "Planner", inUse: true) == "Planner is working · live")
    #expect(watching.label(botName: "Planner", inUse: false) == "On, not in use")
    #expect(watching.note(botName: "Planner") == nil)

    let asking = try #require(Self.cloud(Self.job("bot", owner: false, state: "waiting_controller", needsYou: true))?.live)
    #expect(asking.label(botName: "Planner", inUse: true) == "Needs you at the keyboard")

    let held = try #require(Self.cloud(Self.job("bot", owner: false, held: true))?.live)
    #expect(held.mode == .control && held.label(botName: "Planner", inUse: true) == "You have control")
    #expect(held.note(botName: "Planner") == "Planner is waiting while you have control. Click and type on the screen. Never type passwords here.")

    let mine = try #require(Self.cloud([Self.job("mine", owner: true), Self.job("bot", owner: false)].joined(separator: ","))?.live)
    #expect(mine == LiveTarget(jobId: "mine", mode: .control, owner: true, needsYou: false), "the person’s own lease wins, as on the web")
    #expect(mine.note(botName: "Planner") == "Click and type on the screen. Never type passwords here.")

    #expect(Self.cloud(Self.job("mine", owner: true, view: false))?.live == nil, "a host without a live view keeps the screenshot")
    #expect(Self.cloud(Self.job("bot", owner: false, view: false))?.live == nil)
    #expect(Self.cloud(Self.job("mine", owner: true, state: "acquiring"))?.live == nil)
    #expect(Self.cloud(Self.job("bot", owner: false, state: "completed"))?.live == nil)
  }

  @Test func theSocketCarriesTheSessionOnlyInTheAppsOwnRequest() throws {
    let access = LiveScreenAccess(access: PanelAccess(address: try BotroomAddress.parse("room.example.com"), cookie: "secret-session", http: PanelServer([:])), chatId: "chat 1")
    let request = access.socket(LiveTarget(jobId: "job/1", mode: .watch, owner: false, needsYou: false))
    #expect(request.url?.absoluteString == "wss://room.example.com/api/v1/chats/chat%201/bot-computer/view/ws?jobId=job/1&mode=watch")
    #expect(request.value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=secret-session")
    #expect(request.value(forHTTPHeaderField: "Origin") == "https://room.example.com")
    #expect(access.documentPath == "/api/v1/chats/chat%201/bot-computer/view/app")

    let local = LiveScreenAccess(access: PanelAccess(address: try BotroomAddress.parse("http://127.0.0.1:4310", allowLoopbackHTTP: true), cookie: "c", http: PanelServer([:])), chatId: "c1")
    #expect(local.socket(LiveTarget(jobId: "j", mode: .control, owner: true, needsYou: false)).url?.absoluteString == "ws://127.0.0.1:4310/api/v1/chats/c1/bot-computer/view/ws?jobId=j&mode=control")
  }

  @Test func theDocumentOpensOnlyWithNoNetworkAndAnOpaqueOrigin() async throws {
    let policy = "default-src 'none'; script-src 'nonce-abc'; worker-src blob:; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
    let page = Data("<main>Hello</main>".utf8)
    let html = ["Content-Type": "text/html; charset=utf-8"]
    func reply(_ status: Int, _ headers: [String: String], _ body: Data = page) -> LiveScreenAccess.Reply {
      LiveScreenAccess.reply(HTTPResult(status: status, headers: headers, body: body))
    }
    guard case .document(let document) = reply(200, html.merging(["Content-Security-Policy": policy]) { $1 }) else { Issue.record("The viewer did not open"); return }
    #expect(document.html == page)
    #expect(document.response?.value(forHTTPHeaderField: "Set-Cookie") == nil)
    #expect(document.response?.url == SealedDocument.address, "the view loads at an address that does not exist, so it can reach no origin")

    let unsupported = LiveScreenAccess.Reply.refused("The computer sent an unsupported screen viewer.")
    #expect(reply(200, html) == unsupported, "no policy, no view")
    for loose in [policy.replacingOccurrences(of: "connect-src 'none'", with: "connect-src *"), policy.replacingOccurrences(of: "sandbox allow-scripts", with: "sandbox allow-scripts allow-same-origin"),
                  policy.replacingOccurrences(of: "; sandbox allow-scripts", with: "")] {
      #expect(reply(200, html.merging(["Content-Security-Policy": loose]) { $1 }) == unsupported, "\(loose)")
    }
    #expect(reply(200, ["Content-Type": "application/json", "Content-Security-Policy": policy]) == unsupported)

    let refusal = Data(#"{"error":{"code":"view_unavailable","message":"This computer’s host does not serve a live screen."}}"#.utf8)
    #expect(reply(403, [:], refusal) == .refused("This computer’s host does not serve a live screen."), "the server’s words")
    #expect(reply(401, [:], Data()) == .signedOut)
    #expect(reply(502, [:], Data("<html>".utf8)) == .refused("Couldn’t open the live screen. Try again."))
  }

  @Test func theDocumentIsReadWithTheAppsSessionAndNothingElse() async throws {
    let server = PanelServer([:])
    let access = LiveScreenAccess(access: PanelAccess(address: try BotroomAddress.parse("room.example.com"), cookie: "secret-session", http: server), chatId: "c1")
    #expect(await access.document() == .refused("Couldn’t open the live screen. Try again."))
    let sent = try #require(await server.requests.first)
    #expect(sent.url?.path == "/api/v1/chats/c1/bot-computer/view/app" && sent.httpMethod == "GET")
    #expect(sent.value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=secret-session")
  }

  @Test func theRelayKeepsTheWebsLimits() {
    var relay = LiveRelay()
    #expect(relay.page(["type": "text", "data": "early"]) == .none, "nothing is sent before a socket")
    #expect(relay.page(["type": "connect"]) == .connect)
    #expect(relay.page(["type": "connect"]) == .none, "one socket at a time")
    #expect(relay.page(["type": "text", "data": "keys"]) == .send(.text("keys")))
    #expect(relay.page(["type": "binary", "data": Data([9, 8]).base64EncodedString()]) == .send(.binary(Data([9, 8]))))
    #expect(relay.page(["type": "binary", "data": "%%%"]) == .none)
    #expect(relay.page(["type": "send", "data": ["not": "bytes"]]) == .none)
    #expect(relay.sending == 6)
    relay.sent(6)
    #expect(relay.page(["type": "text", "data": String(repeating: "x", count: LiveRelay.maxMessageBytes + 1)]) == .close("The viewer sent too much input."))

    #expect(relay.arrived(.binary(Data(count: 10))) == .none && relay.pending == 10)
    #expect(relay.page(["type": "received", "bytes": 11]) == .none && relay.pending == 10, "a page cannot release more than arrived")
    #expect(relay.page(["type": "received", "bytes": 4.5]) == .none && relay.pending == 10)
    #expect(relay.page(["type": "received", "bytes": 10]) == .none && relay.pending == 0)
    #expect(relay.arrived(.binary(Data(count: LiveRelay.maxPendingBytes + 1))) == .close("The viewer fell behind."))
    #expect(relay.page(["type": "close"]) == .close(nil))
    relay.ended()
    #expect(relay.page(["type": "close"]) == .none)
    #expect(relay.page(["type": "connect"]) == .connect, "after a close, the viewer can open again")
  }

  @Test func aBinaryMessageTooLongToFitIsRefusedBeforeItDecodes() {
    var relay = LiveRelay()
    #expect(relay.page(["type": "connect"]) == .connect)
    let longest = LiveRelay.maxMessageBytes * 4 / 3 + 4
    #expect(relay.page(["type": "binary", "data": String(repeating: "%", count: longest + 1)]) == .close("The viewer sent too much input."),
            "a string longer than any encoding of the limit closes, even when it is not base64")
    #expect(relay.sending == 0)
    relay.ended()
    #expect(relay.page(["type": "connect"]) == .connect)
    let largest = Data(count: LiveRelay.maxMessageBytes).base64EncodedString()
    #expect(largest.utf8.count <= longest)
    #expect(relay.page(["type": "binary", "data": largest]) == .send(.binary(Data(count: LiveRelay.maxMessageBytes))))
  }

  @Test func aTextMessageIsMeasuredInUTF8BytesBeforeTheAppKeepsIt() {
    var relay = LiveRelay()
    #expect(relay.page(["type": "connect"]) == .connect)
    let wide = String(repeating: "é", count: LiveRelay.maxMessageBytes / 2 + 1)
    #expect(wide.utf16.count <= LiveRelay.maxMessageBytes && wide.utf8.count > LiveRelay.maxMessageBytes)
    #expect(relay.page(["type": "text", "data": wide as NSString]) == .close("The viewer sent too much input."))
    #expect(relay.sending == 0)
    relay.ended()
    #expect(relay.page(["type": "connect"]) == .connect)
    let full = String(repeating: "é", count: LiveRelay.maxMessageBytes / 2)
    #expect(relay.page(["type": "text", "data": full as NSString]) == .send(.text(full)))
  }

  @Test func aClosedSocketSaysWhatTheServerSaid() {
    #expect(LiveScreenAccess.closing(code: 4410, reason: "The bot’s session on this computer ended.", status: nil) == "The bot’s session on this computer ended.")
    #expect(LiveScreenAccess.closing(code: 1011, reason: "The computer could not open its screen.", status: nil) == "The computer could not open its screen.")
    #expect(LiveScreenAccess.closing(code: 1000, reason: "The viewer closed.", status: nil) == nil)
    #expect(LiveScreenAccess.closing(code: 1006, reason: nil, status: 101) == "Couldn’t open the live screen. Try again.")
    #expect(LiveScreenAccess.closing(code: 1006, reason: nil, status: 403) == "Couldn’t open the live screen. Try again.")
  }
}
