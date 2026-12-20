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
struct GroupWidthTests {
  private struct Profiles: ProfileStore {
    let profile: ConnectionProfile
    func load() -> StoredProfiles { StoredProfiles(active: profile, lastAddress: profile.address, allowServices: true) }
    func save(_ profiles: StoredProfiles) throws {}
  }

  private struct Vault: SessionVault {
    func read(origin: String, accountId: String) throws -> String? { "fixture" }
    func write(_ token: String, origin: String, accountId: String) throws {}
    func delete(origin: String, accountId: String) throws {}
  }

  private actor QuietStream: LiveStream {
    func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) { Task { await onSignal(.opened) } }
    func stop() {}
  }

  @Test(.timeLimit(.minutes(2)), arguments: [false, true])
  func aNarrowerWindowKeepsTheNewestMessage(panelOpen: Bool) async throws {
    let preferences = TestPreferences()
    defer { preferences.remove() }
    setenv("BOTROOM_FIXTURE_GROUP", "weekend", 1)
    if panelOpen { setenv("BOTROOM_FIXTURE_GROUPPANEL", "1", 1) }
    defer { unsetenv("BOTROOM_FIXTURE_GROUP"); unsetenv("BOTROOM_FIXTURE_GROUPPANEL") }
    Typography.registerFonts()
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let http = LongGroupHTTP()
    let profile = ConnectionProfile(address: try BotroomAddress.parse("groups.example.com"), account: Account(id: "group-width", name: "Alex", email: "alex@example.com"))
    let cache = RosterCache(base: folder)
    let account = AccountStore(auth: AuthClient(http: http), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612010000", allowLoopbackHTTP: false, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, client: RosterClient(http: http), cache: cache, transcripts: TranscriptClient(http: http),
                openStream: { _, _ in QuietStream() }, openPresenceStream: { _, _, _ in QuietStream() }, commands: CommandClient(http: http),
                storageBase: folder, groups: GroupClient(http: http), onSignedOut: {})
    }
    await rooms.sync()
    defer { rooms.room?.endSession() }
    let host = NSHostingView(rootView: HomeView(store: account, profile: profile, rooms: rooms)
      .defaultAppStorage(preferences.store).environment(\.appReduceMotion, true).foregroundStyle(Palette.foreground).tint(Palette.primary))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 760), styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    try await settle(host)
    try await settle(host)
    #expect(try below(host) < 80)
    for width in [panelOpen ? Int(MacWindowMinimum.panelOpenWidth) : 900, 1280] {
      for step in stride(from: window.frame.width, through: CGFloat(width), by: CGFloat(width) < window.frame.width ? -20 : 20) {
        window.setFrame(NSRect(x: 0, y: 0, width: step, height: 760), display: true)
        try await Task.sleep(for: .milliseconds(16))
      }
      window.setFrame(NSRect(x: 0, y: 0, width: width, height: 760), display: true)
      try await settle(host)
      let left = try below(host)
      print("GROUP-WIDTH panel=\(panelOpen) width=\(width) below=\(left) newest=\(try newest(host))")
      #expect(left < 80, "The newest message leaves the view at \(width) pt.")
      #expect(try newest(host), "The view is blank at \(width) pt.")
      await http.more()
      await rooms.room?.groups.conversation(for: "weekend")?.refresh()
      try await settle(host)
      let after = try below(host)
      print("GROUP-WIDTH panel=\(panelOpen) width=\(width) after a new message below=\(after)")
      #expect(after < 80, "The list stops following the newest message at \(width) pt.")
    }
    if let output = ProcessInfo.processInfo.environment["GROUP_WIDTH_OUTPUT"], let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) {
      host.cacheDisplay(in: host.bounds, to: rep)
      try rep.representation(using: .png, properties: [:])?.write(to: URL(filePath: output).appending(path: "group-width-\(panelOpen).png"))
    }
  }

  private func newest(_ host: NSView) throws -> Bool {
    let scroll = try list(host)
    return try #require(scroll.documentView).bounds.intersects(scroll.contentView.documentVisibleRect)
  }

  private func settle(_ host: NSView) async throws {
    for _ in 0..<20 {
      try await Task.sleep(for: .milliseconds(100))
      host.layoutSubtreeIfNeeded()
    }
  }

  private func below(_ host: NSView) throws -> CGFloat {
    let scroll = try list(host)
    let document = try #require(scroll.documentView)
    return document.bounds.maxY - scroll.contentView.documentVisibleRect.maxY + scroll.contentInsets.bottom
  }

  private func list(_ host: NSView) throws -> NSScrollView {
    try #require(descendants(host).compactMap { $0 as? NSScrollView }.max { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height })
  }

  private func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
}

private actor LongGroupHTTP: HTTPClient {
  private var total = 24
  func more() { total += 1 }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let bots: [[String: Any]] = [["id": "chef", "name": "Chef"]]
    let group: [String: Any] = ["id": "weekend", "name": "Weekend", "archived": false, "persistent": true, "revision": 1,
      "people": [["key": "owner", "name": "Alex", "you": true]], "bots": ["chef"], "preview": "", "unread": 0, "created": 1000, "lastActivity": 2000]
    let data: [String: Any]
    switch request.url?.path {
    case "/api/v1/state": data = ["bots": bots, "chats": []]
    case "/api/v1/workspace": data = ["bots": bots, "chats": [], "groups": [group], "viewer": ["owner": true]]
    case "/api/v1/groups/weekend/transcript":
      let text = (1...5).map { "Paragraph \($0) has enough words to wrap over another line as soon as the window becomes narrower than it was before." }.joined(separator: "\n\n")
      let rows: [[String: Any]] = (1...total).map { index in
        index % 2 == 1
          ? ["id": "m\(index)", "kind": "person", "at": 1_794_800_000_000 + index * 1000, "body": text, "authorName": "Alex", "you": true, "addressed": ["chef"]]
          : ["id": "m\(index)", "kind": "bot", "at": 1_794_800_000_000 + index * 1000, "body": text, "botId": "chef", "chatId": "backing"]
      }
      data = ["group": ["id": "weekend", "name": "Weekend", "revision": 1], "items": rows,
              "window": ["start": 0, "total": total, "firstId": "m1", "lastId": "m\(total)", "hasEarlier": false, "hasLater": false],
              "status": [], "queued": [], "retry": [], "readThrough": 2]
    case "/api/v1/groups/weekend/message-interactions/read":
      let input = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      data = ["messages": (input?["targets"] as? [[String: Any]] ?? []).map { ["target": $0, "revision": 0, "reactions": []] }]
    default: throw .unreachable
    }
    guard let body = try? JSONSerialization.data(withJSONObject: ["data": data, "meta": ["requestId": "group-width", "contractVersion": "1"]]) else { throw .unreachable }
    return HTTPResult(status: 200, headers: [:], body: body)
  }
}
#endif
