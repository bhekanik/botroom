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
@testable import BotroomFaces

@MainActor @Suite(.serialized) struct MacConversationDesignRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["MAC_CONVERSATION_DESIGN_OUTPUT"] != nil))
  func writesTheActualMacWindow() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.regular)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["MAC_CONVERSATION_DESIGN_OUTPUT"]))
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let profile = ConnectionProfile(address: try BotroomAddress.parse("design.example.com"),
                                    account: Account(id: "design", name: "Alex Morgan", email: "design@example.com"))
    let http = try MacDesignHTTP()
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(http: http), vault: MacDesignVault(),
                               profiles: MacDesignProfiles(profile: profile), currentBuild: "202611142305",
                               allowLoopbackHTTP: false, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, client: RosterClient(http: http), cache: cache,
                transcripts: TranscriptClient(http: http), openStream: { _, _ in MacDesignStream() },
                storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    defer { rooms.room?.endSession() }
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.dark, .light] {
      let host = NSHostingView(rootView: HomeView(store: account, profile: profile, rooms: rooms)
        .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
        .foregroundStyle(Palette.foreground).tint(Palette.primary))
      let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                            styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
      window.contentView = host
      window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
      window.titlebarAppearsTransparent = true
      if ProcessInfo.processInfo.environment["MAC_CONVERSATION_CAPTURE_SIGNAL"] != nil {
        window.level = .floating
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
      }
      window.makeKeyAndOrderFront(nil)
      window.orderFrontRegardless()
      NSApplication.shared.activate()
      defer { window.orderOut(nil) }
      await settle(host)
      let list = try #require(descendants(host).compactMap { $0 as? NSTableView }.first)
      list.selectRowIndexes(IndexSet(integer: 4), byExtendingSelection: false)
      await settle(host)
      #expect(list.selectedRow == 4)
      print("MAC_DESIGN active=\(NSApplication.shared.isActive) policy=\(NSApplication.shared.activationPolicy().rawValue) visible=\(window.isVisible) occlusion=\(window.occlusionState.rawValue) key=\(window.isKeyWindow)")
      #expect(rooms.room?.conversation(forBot: "b3")?.window?.messages.isEmpty == false,
              "The comp must contain the real selected conversation, not just a roster.")
      if let signal = ProcessInfo.processInfo.environment["MAC_CONVERSATION_CAPTURE_SIGNAL"] {
        let folder = URL(filePath: signal)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = scheme == .dark ? "dark" : "light"
        let frame = window.frame
        let screen = try #require(window.screen)
        let metadata: [String: Any] = ["frame": [frame.minX, frame.minY, frame.width, frame.height],
                                       "screen": [screen.frame.minX, screen.frame.minY, screen.frame.width, screen.frame.height],
                                       "scale": screen.backingScaleFactor, "window": window.windowNumber]
        try JSONSerialization.data(withJSONObject: metadata).write(to: folder.appending(path: "\(name).ready.json"), options: .atomic)
        let deadline = ContinuousClock.now + .seconds(45)
        while !FileManager.default.fileExists(atPath: folder.appending(path: "\(name).done").path), ContinuousClock.now < deadline {
          try await Task.sleep(for: .milliseconds(100))
        }
        #expect(FileManager.default.fileExists(atPath: folder.appending(path: "\(name).done").path), "The external device-tool capture must finish.")
      }
      for scroll in descendants(host).compactMap({ $0 as? NSScrollView }) {
        print("MAC_DESIGN_SCROLL frame=\(scroll.frame) clip=\(scroll.contentView.bounds) document=\(String(describing: scroll.documentView?.frame)) insets=\(scroll.contentInsets)")
      }
      let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: rep)
      let image = try #require(rep.cgImage)
      let file = output.appending(path: "mac-\(scheme == .dark ? "dark" : "light").png")
      let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
      CGImageDestinationAddImage(destination, image, nil)
      #expect(CGImageDestinationFinalize(destination))
      print("Mac source comp: \(file.path)")
    }
  }

  @Test(arguments: [10])
  func latestReplyHidesJumpAndEarlierHistoryOffersIt(repetitions: Int) async throws {
    Typography.registerFonts()
    let http = try MacDesignHTTP(repetitions: repetitions)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse("design.example.com")
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "design", name: "Alex", email: "design@example.com")),
                         cookie: "fixture", client: RosterClient(http: http), cache: RosterCache(base: directory),
                         transcripts: TranscriptClient(http: http), openStream: { _, _ in MacDesignStream() },
                         storageBase: directory, onSignedOut: {})
    await room.read()
    defer { room.endSession() }
    let conversation = try #require(room.conversation(forBot: "b3"))
    let bot = try #require(room.bots.first { $0.id == "b3" })
    let probe = TranscriptScrollProbe()
    let host = NSHostingView(rootView: NavigationSplitView {
      Text("Bots").frame(width: 272)
    } detail: {
      ConversationView(bot: bot, room: room)
    }.environment(\.transcriptScrollProbe, probe).environment(\.appReduceMotion, true))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    await settle(host)
    #expect(conversation.window?.messages.count == repetitions * 4)
    let scroll = try #require(descendants(host).compactMap { $0 as? NSScrollView }.first)
    print("MAC_JUMP initial repetitions=\(repetitions) clip=\(scroll.contentView.bounds) document=\(String(describing: scroll.documentView?.frame)) insets=\(scroll.contentInsets)")
    #expect(distanceFromBottom(scroll) < 80, "Opening must keep the actual latest reply in view, beyond merely hiding Jump.")
    #expect(probe.jumpVisible?() == false, "An open conversation already at its latest reply must not offer Jump.")
    if repetitions > 1 {
      let scrollToStart = try #require(probe.scrollToStart)
      scrollToStart()
      await settle(host)
      print("MAC_JUMP earlier clip=\(scroll.contentView.bounds) document=\(String(describing: scroll.documentView?.frame)) insets=\(scroll.contentInsets)")
      #expect(distanceFromBottom(scroll) > scroll.contentView.bounds.height, "The history check must start more than one screen above the latest reply.")
      #expect(probe.jumpVisible?() == true, "Earlier history more than one screen above the latest reply must offer Jump.")
      let jump = try #require(probe.jump)
      jump()
      await settle(host)
      #expect(distanceFromBottom(scroll) < 80, "Jump must reach the actual bottom after lazy rows settle.")
      #expect(probe.jumpVisible?() == false, "Jump must clear after the latest reply becomes visible.")
    }
  }

  private func distanceFromBottom(_ scroll: NSScrollView) -> CGFloat {
    (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.maxY + scroll.contentInsets.bottom
  }

  private func settle(_ host: NSView) async {
    for _ in 0..<20 { try? await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }
  private func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
}

private struct MacDesignProfiles: ProfileStore {
  let profile: ConnectionProfile
  func load() -> StoredProfiles { StoredProfiles(active: profile, lastAddress: profile.address, allowServices: true) }
  func save(_ profiles: StoredProfiles) throws {}
}
private struct MacDesignVault: SessionVault {
  func read(origin: String, accountId: String) throws -> String? { "design" }
  func write(_ token: String, origin: String, accountId: String) throws {}
  func delete(origin: String, accountId: String) throws {}
}
private actor MacDesignStream: LiveStream {
  func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
  func stop() {}
}
private struct MacDesignHTTP: HTTPClient {
  let state: Data
  let transcript: Data
  init(repetitions: Int = 1) throws {
    let names = ["HeadBot", "DevBot", "PA", "BudgetBot", "ButlerBot", "AccountantBot", "InvestBot", "HunterBot"]
    let colors = ["ivory", "graphite", "tangerine", "magenta", "ivory", "teal", "graphite", "amber"]
    let bots: [[String: Any]] = names.enumerated().map { index, name in
      ["id": "b\(index)", "name": name, "face": ["v": 1, "body": index.isMultiple(of: 2) ? "blob" : "pebble", "color": colors[index], "eyes": "pill", "eyeScale": 1]]
    }
    let previews = ["The plan is ready for you to review.", "The build passes on both platforms.", "I found three places for the weekend.", "The monthly budget is ready to review.", "Hello. What can I help with?", "The receipts are filed and checked.", "Your summary is ready.", "I found two roles that fit."]
    let chats: [[String: Any]] = names.indices.map { ["id": "c\($0)", "botId": "b\($0)", "preview": previews[$0]] }
    state = try JSONSerialization.data(withJSONObject: ["data": ["bots": bots, "chats": chats, "attention": ["count": 2]], "meta": ["requestId": "design"]])
    let messages = [("user", "Can you compare this month's spending with the plan?"),
                    ("assistant", "The month is on track. The regular bills are covered, and there is room for the weekend trip.\n\n## Three things to check\n\n- The train tickets are within the travel budget.\n- One annual renewal is due next week.\n- I left the household buffer untouched."),
                    ("user", "Keep the buffer. Show me what changed since last week."),
                    ("assistant", "The train tickets are the only new planned cost. I saved the comparison so you can review it before deciding.")]
    let repeated = Array(repeating: messages, count: repetitions).flatMap { $0 }
    let entries: [[String: Any]] = repeated.enumerated().map { index, item in
      ["id": index + 1, "model": [["role": item.0, "content": item.1, "timestamp": 1_794_650_400_000 + index * 60_000]]]
    }
    transcript = try JSONSerialization.data(withJSONObject: ["data": ["entries": entries, "window": ["start": 0, "total": repeated.count, "firstId": 1, "lastId": repeated.count, "hasEarlier": false, "hasLater": false]], "meta": ["requestId": "design", "contractVersion": "1"]])
  }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    guard request.httpMethod == nil || request.httpMethod == "GET" else { throw .offline }
    let data = request.url?.path == "/api/v1/capabilities"
      ? Data(#"{"data":{"contractVersion":"1","operations":["state.read"],"limits":{"messageCharacters":32000,"attachmentCount":4}},"meta":{"requestId":"design"}}"#.utf8)
      : request.url?.path == "/api/v1/state" ? state : transcript
    return HTTPResult(status: 200, headers: [:], body: data)
  }
}
#endif
