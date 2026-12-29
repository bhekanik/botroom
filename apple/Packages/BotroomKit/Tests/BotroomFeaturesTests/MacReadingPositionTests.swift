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
struct MacReadingPositionTests {
  @Test(arguments: [137.0])
  func reopeningKeepsThePartiallyReadMessageInPlace(scrollOffset: Double) async throws {
    let fixture = try await Fixture()
    defer { fixture.close() }
    try await fixture.settle()
    let saved = try await fixture.read(at: scrollOffset)
    fixture.host.rootView = AnyView(Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity))
    try await fixture.settle()
    print("MAC-READING saved=\(String(describing: fixture.store.readingAnchor)) offset=\(fixture.store.readingAnchorOffset)")
    fixture.mount()
    try await fixture.settle()
    let restored = try fixture.offset(of: saved.id)
    print("MAC-READING reopen id=\(saved.id) before=\(saved.offset) after=\(restored)")
    #expect(abs(restored - saved.offset) < 1, "Returning to a bot must retain the same point within the message.")
  }

  @Test func shorteningTheWindowKeepsTheReadingPosition() async throws {
    let fixture = try await Fixture()
    defer { fixture.close() }
    try await fixture.settle()
    let saved = try await fixture.read(at: 137)
    fixture.window.setContentSize(NSSize(width: 760, height: 500))
    try await fixture.settle()
    #expect(abs(try fixture.offset(of: saved.id) - saved.offset) < 1)
    #expect(fixture.probe.jumpVisible?() == true)
  }

  @Test func openingDetailsAndWritingSeveralLinesKeepTheSameReadingPosition() async throws {
    let fixture = try await Fixture()
    defer { fixture.close() }
    try await fixture.settle()
    let saved = try await fixture.read(at: 137)
    let initial = try #require(fixture.probe.viewportFrame)
    let composer = fixture.room.composer(forBot: fixture.bot.id)
    composer.draft = "First line\nSecond line\nThird line"
    try await fixture.settle()
    #expect(abs(try fixture.offset(of: saved.id) - saved.offset) < 1)
    let typing = try #require(fixture.probe.viewportFrame)
    #expect(typing.height < initial.height)
    fixture.preferences.store.set(true, forKey: BotPanel.openKey)
    try await fixture.settle()
    #expect(abs(try fixture.offset(of: saved.id) - saved.offset) < 1)
    let panel = try #require(fixture.probe.viewportFrame)
    #expect(panel.width < typing.width)
    fixture.preferences.store.set(false, forKey: BotPanel.openKey)
    try await fixture.settle()
    #expect(abs(try fixture.offset(of: saved.id) - saved.offset) < 1)
    #expect(composer.draft == "First line\nSecond line\nThird line")
  }

  @Test func switchingBotsKeepsTheirReadingPointsSeparate() async throws {
    let fixture = try await Fixture()
    defer { fixture.close() }
    try await fixture.settle()
    let first = try await fixture.read(at: 137)
    let other = RosterBot(id: "other", name: "Other fixture")
    fixture.mount(bot: other)
    try await fixture.settle()
    let second = try await fixture.read(at: 2_000)
    fixture.mount()
    try await fixture.settle()
    #expect(abs(try fixture.offset(of: first.id) - first.offset) < 1)
    fixture.mount(bot: other)
    try await fixture.settle()
    #expect(abs(try fixture.offset(of: second.id) - second.offset) < 1)
  }

  @MainActor private final class Fixture {
    let preferences = TestPreferences()
    let store: ConversationStore
    let room: RoomStore
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let bot = RosterBot(id: "reading", name: "Reading fixture")
    let host = NSHostingView(rootView: AnyView(EmptyView()))
    let window: NSWindow
    var probe = TranscriptScrollProbe()

    init() async throws {
      Typography.registerFonts()
      let address = try BotroomAddress.parse("reading.example.com")
      let http = try ReadingHTTP()
      room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "reading", name: "Reader", email: "reading@example.com")),
                       cookie: "fixture", client: RosterClient(http: http), cache: RosterCache(base: directory),
                       transcripts: TranscriptClient(http: http), storageBase: directory, onSignedOut: {})
      await room.read()
      store = try #require(room.conversation(forBot: "reading"))
      await store.open()
      window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 650),
                        styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
      window.contentView = host
      window.orderFront(nil)
      mount()
    }

    func mount(bot selected: RosterBot? = nil) {
      probe = TranscriptScrollProbe()
      host.rootView = AnyView(ConversationView(bot: selected ?? bot, room: room)
        .defaultAppStorage(preferences.store)
        .environment(\.appReduceMotion, true)
        .environment(\.transcriptScrollProbe, probe))
    }

    func settle() async throws {
      for _ in 0..<12 {
        try await Task.sleep(for: .milliseconds(50))
        host.layoutSubtreeIfNeeded()
      }
    }

    func read(at target: CGFloat) async throws -> (id: String, offset: CGFloat) {
      let start = try #require(probe.scrollToStart)
      start()
      try await settle()
      let scroll = try #require(scrollView())
      let document = try #require(scroll.documentView)
      scroll.contentView.scroll(to: NSPoint(x: 0, y: target))
      scroll.reflectScrolledClipView(scroll.contentView)
      try await settle()
      let viewport = try #require(probe.viewportFrame)
      let row = try #require(probe.rowFrames.filter { $0.value.intersects(viewport) && !$0.key.hasPrefix("day-") }
        .min { $0.value.minY < $1.value.minY })
      let offset = row.value.minY - viewport.minY
      print("MAC-READING control id=\(row.key) offset=\(offset) clip=\(scroll.contentView.bounds) document=\(document.bounds) jump=\(String(describing: probe.jumpVisible?()))")
      #expect(abs(offset) > 5, "The control must stop partway through a message.")
      #expect(document.bounds.height - scroll.contentView.bounds.maxY > scroll.bounds.height,
              "The reading control must be more than one viewport above the latest reply.")
      return (row.key, offset)
    }

    func offset(of id: String) throws -> CGFloat {
      let viewport = try #require(probe.viewportFrame)
      let row = try #require(probe.rowFrames[id])
      #expect(row.intersects(viewport), "The saved message must still overlap the viewport.")
      return row.minY - viewport.minY
    }

    func scrollView() -> NSScrollView? {
      descendants(host).compactMap { $0 as? NSScrollView }.max { $0.bounds.height < $1.bounds.height }
    }

    func close() {
      host.rootView = AnyView(EmptyView())
      window.orderOut(nil)
      window.contentView = nil
      preferences.remove()
      store.close()
      room.endSession()
      try? FileManager.default.removeItem(at: directory)
    }

    private func descendants(_ view: NSView) -> [NSView] {
      view.subviews.flatMap { [$0] + descendants($0) }
    }
  }
}

private struct ReadingHTTP: HTTPClient {
  let body: Data

  init() throws {
    let entries: [[String: Any]] = (1...40).map { index in
      let text = (1...(index % 4 + 2)).map { paragraph in
        "Message \(index), paragraph \(paragraph). A longer passage wraps across several lines while the person reads it and changes the window width."
      }.joined(separator: "\n\n")
      return ["id": index, "model": [["role": index.isMultiple(of: 2) ? "assistant" : "user", "content": text,
                                        "timestamp": 1_700_000_000_000]]]
    }
    body = try JSONSerialization.data(withJSONObject: [
      "data": ["entries": entries, "window": ["start": 0, "total": 40, "firstId": 1, "lastId": 40,
                                                 "hasEarlier": false, "hasLater": false]],
      "meta": ["requestId": "reading", "contractVersion": "1"],
    ])
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    if request.url?.path == "/api/v1/state" {
      return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"reading","name":"Reading fixture"},{"id":"other","name":"Other fixture"}],"chats":[{"id":"reading","botId":"reading","archived":false},{"id":"other","botId":"other","archived":false}]},"meta":{"requestId":"reading"}}"#.utf8))
    }
    return HTTPResult(status: 200, headers: [:], body: body)
  }
}
#endif
