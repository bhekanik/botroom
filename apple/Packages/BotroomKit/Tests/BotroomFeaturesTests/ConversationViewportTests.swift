#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor
@Suite(.serialized)
struct ConversationViewportTests {
  @Test(arguments: [false, true], [false, true])
  func loadedMessagesOverlapTheViewport(withComposer: Bool, panelOpen: Bool) async throws {
    let preferences = TestPreferences()
    defer { preferences.remove() }
    preferences.store.set(panelOpen, forKey: BotPanel.openKey)
    Typography.registerFonts()
    let address = try BotroomAddress.parse("botroom.example.com")
    let client = try ViewportFixture()
    let page = try #require(TranscriptPage.decode(client.transcript))
    #expect(page.messages.count == 3)
    let cacheDirectory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: cacheDirectory) }
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "probe", name: "Probe", email: "probe@example.com")),
                         cookie: "fixture", client: RosterClient(http: client), cache: RosterCache(base: cacheDirectory),
                         transcripts: TranscriptClient(http: client), onSignedOut: {})
    await room.read()
    let store = try #require(room.conversation(forBot: "viewport-bot"))
    let bot = try #require(room.bots.first)
    let conversation: AnyView
    if withComposer {
      conversation = AnyView(ConversationView(bot: bot, room: room, account: nil) {
        TextField("Message", text: .constant("A multiline\ncomposer"), axis: .vertical)
          .lineLimit(1...5).padding(12).background(Palette.card)
      })
    } else {
      conversation = AnyView(ConversationView(bot: bot, room: room))
    }
    let content = NavigationSplitView {
      Text(bot.name).navigationSplitViewColumnWidth(min: 232, ideal: 272, max: 360)
    } detail: {
      VStack(spacing: 0) { conversation }
    }
    .frame(width: 900, height: 600)
    .defaultAppStorage(preferences.store)
    .background(Palette.background)
    .foregroundStyle(Palette.foreground)
    let host = NSHostingView(rootView: content)
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 600),
                          styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer { window.orderOut(nil) }
    for _ in 0..<30 {
      try await Task.sleep(for: .milliseconds(100))
      host.layoutSubtreeIfNeeded()
    }
    #expect(store.phase == .loaded)
    #expect(store.window?.messages.count == 3)
    let scroll = try #require(descendants(host).compactMap { $0 as? NSScrollView }
      .max { $0.frame.height < $1.frame.height })
    let document = try #require(scroll.documentView)
    print("VIEWPORT composer=\(withComposer) document=\(document.bounds) visible=\(scroll.contentView.documentVisibleRect)")
    #expect(document.bounds.intersects(scroll.contentView.documentVisibleRect),
            "Loaded messages must overlap the visible transcript, including with an empty composer slot.")
    if let directory = ProcessInfo.processInfo.environment["CONVERSATION_VIEWPORT_SNAPSHOTS"] {
      let output = URL(filePath: directory).appending(path: withComposer ? "with-composer\(panelOpen ? "-panel" : "").png" : "readonly\(panelOpen ? "-panel" : "").png")
      try FileManager.default.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)
      let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: rep)
      let image = try #require(rep.cgImage)
      let destination = try #require(CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil))
      CGImageDestinationAddImage(destination, image, nil)
      #expect(CGImageDestinationFinalize(destination))
    }
  }

  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }
}

private struct ViewportFixture: HTTPClient {
  let transcript: Data
  let state = Data(#"{"data":{"bots":[{"id":"viewport-bot","name":"Viewport test"}],"chats":[{"id":"viewport-chat","botId":"viewport-bot","archived":false}]},"meta":{"requestId":"probe"}}"#.utf8)

  init() throws {
    let text = (1...80).map { "Paragraph \($0) makes this message taller than the conversation viewport." }.joined(separator: "\n\n")
    let messages = [("user", "Hello."), ("assistant", text), ("user", "The latest message.")]
    let entries: [[String: Any]] = messages.enumerated().map { index, message in
      ["id": index + 1, "model": [["role": message.0, "content": message.1, "timestamp": 1_700_000_000_000]]]
    }
    transcript = try JSONSerialization.data(withJSONObject: [
      "data": ["entries": entries, "window": ["start": 0, "total": 3, "firstId": 1, "lastId": 3,
                                               "hasEarlier": false, "hasLater": false]],
      "meta": ["requestId": "00000000-0000-0000-0000-000000000001", "contractVersion": "1"],
    ])
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    try? await Task.sleep(for: .milliseconds(50))
    return HTTPResult(status: 200, headers: ["content-type": "application/json"],
                      body: request.url?.path == "/api/v1/state" ? state : transcript)
  }
}
#endif
