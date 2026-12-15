#if os(macOS)
import AppKit
import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized)
struct MacSendFollowTests {
  @Test func aSendFromAPlaceAboveTheEndShowsTheNewMessage() async throws {
    Typography.registerFonts()
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let http = try SendFollowHTTP()
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse("follow.example.com"),
                                                   account: Account(id: "follow", name: "Follower", email: "follow@example.com")),
                         cookie: "fixture", client: RosterClient(http: http), cache: RosterCache(base: directory),
                         transcripts: TranscriptClient(http: http), commands: CommandClient(http: http), storageBase: directory,
                         onSignedOut: {})
    await room.read()
    let store = try #require(room.conversation(forBot: "follow"))
    await store.open()
    store.readingAnchor = try #require(store.window?.messages.first?.id)
    store.readingAnchorOffset = 0
    let bot = try #require(room.bots.first)
    let probe = TranscriptScrollProbe()
    let host = NSHostingView(rootView: AnyView(ConversationView(bot: bot, room: room)
      .environment(\.appReduceMotion, true)
      .environment(\.transcriptScrollProbe, probe)))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 650),
                                 styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer {
      host.rootView = AnyView(EmptyView())
      window.orderOut(nil)
      window.contentView = nil
      store.close()
      room.endSession()
      try? FileManager.default.removeItem(at: directory)
    }
    func settle() async throws {
      for _ in 0..<12 {
        try await Task.sleep(for: .milliseconds(50))
        host.layoutSubtreeIfNeeded()
      }
    }
    func below() throws -> CGFloat {
      func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
      let scroll = try #require(descendants(host).compactMap { $0 as? NSScrollView }.max { $0.bounds.height < $1.bounds.height })
      let document = try #require(scroll.documentView)
      return document.bounds.height - scroll.contentView.bounds.maxY
    }
    try await settle()
    #expect(try below() > 650, "The reader must start more than a screen above the end.")

    let send = try #require(room.composer(forBot: "follow").ask("Follow this send", working: false))
    await send.value
    try await settle()
    #expect(room.composer(forBot: "follow").outgoing.map(\.text) == ["Follow this send"])
    #expect(try below() < 80, "A send must scroll to the new message.")
    #expect(probe.jumpVisible?() == false)
  }
}

private struct SendFollowHTTP: HTTPClient {
  let page: Data
  let after: Data

  init() throws {
    let entries: [[String: Any]] = (1...40).map { index in
      let text = (1...(index % 4 + 2)).map { "Message \(index), paragraph \($0). A longer passage wraps across several lines." }
        .joined(separator: "\n\n")
      return ["id": index, "model": [["role": index.isMultiple(of: 2) ? "assistant" : "user", "content": text,
                                        "timestamp": 1_700_000_000_000]]]
    }
    func body(_ entries: [[String: Any]], start: Int) throws -> Data {
      try JSONSerialization.data(withJSONObject: [
        "data": ["entries": entries, "window": ["start": start, "total": 40, "firstId": entries.first?["id"] ?? NSNull(),
                                                   "lastId": entries.last?["id"] ?? NSNull(), "hasEarlier": false, "hasLater": false]],
        "meta": ["requestId": "follow", "contractVersion": "1"],
      ])
    }
    page = try body(entries, start: 0)
    after = try body([], start: 40)
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url?.path ?? ""
    if path == "/api/v1/state" {
      return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"follow","name":"Follow fixture"}],"chats":[{"id":"follow","botId":"follow","archived":false}]},"meta":{"requestId":"follow"}}"#.utf8))
    }
    if request.httpMethod == "POST", path.hasSuffix("/messages") {
      let sent = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      let operation = sent?["operationId"] as? String ?? ""
      let receipt = #"{"data":{"operationId":"\#(operation)","operation":"chat.submit","chatId":"follow","admission":"accepted","execution":"running","native":{"kind":"run","runId":"a2513737-ff9c-42fc-878f-e120eb31ae94","submissionId":1}},"meta":{"requestId":"2b6a8c8c-3725-4a97-a915-b93a070f21bf","contractVersion":"1"}}"#
      return HTTPResult(status: 202, headers: [:], body: Data(receipt.utf8))
    }
    let after = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems?.contains { $0.name == "after" } == true
    return HTTPResult(status: 200, headers: [:], body: after ? self.after : page)
  }
}
#endif
