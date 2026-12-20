#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct BotListMacRender {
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
    func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
    func stop() {}
  }

  private static var environment: [String: String] { ProcessInfo.processInfo.environment }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["BOT_LIST_OUTPUT"] != nil))
  func writesTheMacListAndWhatEachRowOpens() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(Self.environment["BOT_LIST_OUTPUT"]))
    let origin = Self.environment["BOT_LIST_ORIGIN"] ?? "http://127.0.0.1:36020"
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      let name = scheme == .dark ? "dark" : "light"
      for open in [nil, "bot:pa", "bot:news", "bot:chef", "group:weekend", "group:kitchen"] as [String?] {
        try await reset(origin, [:])
        unsetenv("BOTROOM_FIXTURE_OPEN")
        unsetenv("BOTROOM_FIXTURE_GROUP")
        if let open, open.hasPrefix("bot:") { setenv("BOTROOM_FIXTURE_OPEN", open, 1) }
        if let open, open.hasPrefix("group:") { setenv("BOTROOM_FIXTURE_GROUP", String(open.dropFirst(6)), 1) }
        try await capture(origin, scheme, output.appending(path: "mac-\(open?.replacingOccurrences(of: ":", with: "-") ?? "list")-\(name).png"))
      }
      unsetenv("BOTROOM_FIXTURE_GROUP")
      unsetenv("BOTROOM_FIXTURE_OPEN")
      try await reset(origin, ["calm": true])
      try await capture(origin, scheme, output.appending(path: "mac-calm-\(name).png"))
    }
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["BOT_LIST_OUTPUT"] != nil))
  func writesTheSidebarsRows() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(Self.environment["BOT_LIST_OUTPUT"]))
    let origin = Self.environment["BOT_LIST_ORIGIN"] ?? "http://127.0.0.1:36020"
    try await reset(origin, [:])
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let room = RoomStore(profile: ConnectionProfile(address: try BotroomAddress.parse(origin, allowLoopbackHTTP: true), account: Account(id: UUID().uuidString, name: "Alex Morgan", email: "design@example.com")),
                         cookie: "fixture", cache: RosterCache(base: directory), openStream: { _, _ in QuietStream() }, storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    await room.groups.read()
    for scheme in [ColorScheme.light, .dark] {
      for width in [232.0, 272.0] {
        let rows = VStack(alignment: .leading, spacing: 8) {
          ForEach(room.bots) { RosterRow(bot: $0, faceSize: 32, timeZone: room.timeZone) }
          ForEach(room.groups.summaries) { GroupRosterRow(group: $0, bots: room.groups.bots, faceSize: 32) }
        }
        .padding(10).frame(width: width).background(Palette.background).foregroundStyle(Palette.foreground)
        .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
        let renderer = ImageRenderer(content: rows)
        renderer.scale = 2
        let image = try #require(renderer.cgImage)
        let file = output.appending(path: "mac-rows-\(Int(width))-\(scheme == .dark ? "dark" : "light").png")
        let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, nil)
        #expect(CGImageDestinationFinalize(destination))
      }
    }
  }

  private func reset(_ origin: String, _ options: [String: Any]) async throws {
    var request = URLRequest(url: try #require(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: options)
    _ = try await URLSession.shared.data(for: request)
  }

  private func capture(_ origin: String, _ scheme: ColorScheme, _ file: URL) async throws {
    let preferences = TestPreferences()
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: UUID().uuidString, name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(http: URLSessionHTTPClient()), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612011200", allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, client: RosterClient(), cache: cache, openStream: { _, _ in QuietStream() }, storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    let host = NSHostingView(rootView: AnyView(HomeView(store: account, profile: profile, rooms: rooms)
      .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true).defaultAppStorage(preferences.store)
      .foregroundStyle(Palette.foreground).tint(Palette.primary)))
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780), styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.titlebarAppearsTransparent = true
    window.setFrame(NSRect(x: 0, y: 0, width: 1180, height: 780), display: true)
    window.orderFront(nil)
    for _ in 0..<50 {
      try await Task.sleep(for: .milliseconds(100))
      host.layoutSubtreeIfNeeded()
    }
    let shown = window.attachedSheet?.contentView ?? host
    let rep = try #require(shown.bitmapImageRepForCachingDisplay(in: shown.bounds))
    shown.cacheDisplay(in: shown.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    if let sheet = window.attachedSheet { window.endSheet(sheet) }
    rooms.room?.endSession()
    preferences.remove()
    window.orderOut(nil)
    window.contentView = nil
    try? FileManager.default.removeItem(at: directory)
  }
}
#endif
