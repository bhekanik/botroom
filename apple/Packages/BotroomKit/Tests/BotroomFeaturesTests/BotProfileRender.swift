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

@MainActor @Suite(.serialized) struct BotProfileRender {
  private struct Profiles: ProfileStore {
    let profile: ConnectionProfile
    func load() -> StoredProfiles { StoredProfiles(active: profile, lastAddress: profile.address, allowServices: true) }
    func save(_ profiles: StoredProfiles) throws {}
  }

  private struct Vault: SessionVault {
    func read(origin: String, accountId: String) throws -> String? { "design-only" }
    func write(_ token: String, origin: String, accountId: String) throws {}
    func delete(origin: String, accountId: String) throws {}
  }

  private static var environment: [String: String] { ProcessInfo.processInfo.environment }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["PROFILE_OUTPUT"] != nil))
  func writesTheMacWindowPanelAndSheets() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(Self.environment["PROFILE_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let held = UserDefaults.standard.object(forKey: "profile.panelOpen")
    UserDefaults.standard.set(true, forKey: "profile.panelOpen")
    defer { UserDefaults.standard.set(held, forKey: "profile.panelOpen") }
    for scheme in [ColorScheme.light, .dark] {
      try await reset(["people": true])
      try await withRoom { account, profile, rooms, room in
        setenv("BOTROOM_FIXTURE_OPEN", "bot:planner", 1)
        let home = HomeView(store: account, profile: profile, rooms: rooms)
        UserDefaults.standard.set(false, forKey: "profile.panelOpen")
        try await write("closed", width: 1280, height: 820, scheme: scheme, to: output, wait: 4) { home }
        UserDefaults.standard.set(true, forKey: "profile.panelOpen")
        try await write("panel", width: 1280, height: 820, scheme: scheme, to: output, wait: 4) { home }
        try await write("panel-narrow", width: 900, height: 600, scheme: scheme, to: output, wait: 3) { home }
        let store = room.botProfiles.store(forBot: "planner")
        await store.refresh()
        let opened = try #require(store.value)
        let face = RosterFace.spec(for: try #require(room.bots.first { $0.id == "planner" }))
        try await write("face-editor", width: 300, height: 430, scheme: scheme, to: output) {
          FaceEditor(botId: "planner", name: "Planner", store: store, opened: opened, before: face, draft: .constant(FaceSpec(body: .star, color: .magenta, eyes: .round)))
        }
        try await write("instructions", width: 460, height: 520, scheme: scheme, to: output) { InstructionsEditor(name: "Planner", store: store, opened: opened) }
        try await write("share", width: 460, height: 600, scheme: scheme, to: output) { ShareBotView(name: "Planner", face: face, store: store, web: profile.address.origin) }
        try await write("clear", width: 460, height: 600, scheme: scheme, to: output) { ClearConversationView(name: "Planner", store: store, connected: true) }
        try await write("delete", width: 460, height: 560, scheme: scheme, to: output) { DeleteBotView(name: "Planner", store: store) {} }
        try await write("new-bot", width: 440, height: 520, scheme: scheme, to: output) { NewBotView(room: room) { _ in } }
        #expect(await store.save(.rename("Garden"), opened: opened) == .done)
        try await write("mentions", width: 460, height: 520, scheme: scheme, to: output) { MentionsView(name: "Garden", formerName: "Planner", store: store) }
        try await write("panel-renamed", width: 1280, height: 820, scheme: scheme, to: output, wait: 4) { home }
      }
      try await reset(["mine": false])
      try await withRoom { account, profile, rooms, _ in
        try await write("panel-member", width: 1280, height: 820, scheme: scheme, to: output, wait: 4) { HomeView(store: account, profile: profile, rooms: rooms) }
      }
      try await reset(["empty": true])
      try await withRoom { account, profile, rooms, _ in
        try await write("empty", width: 1280, height: 820, scheme: scheme, to: output, wait: 2) { HomeView(store: account, profile: profile, rooms: rooms) }
      }
    }
  }

  private static func windowImage(_ window: NSWindow) -> CGImage? {
    typealias Capture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage") else { return nil }
    let includingWindow: UInt32 = 1 << 3, boundsIgnoreFraming: UInt32 = 1 << 0
    return unsafeBitCast(symbol, to: Capture.self)(.null, includingWindow, UInt32(window.windowNumber), boundsIgnoreFraming)?.takeRetainedValue()
  }

  private var origin: String { Self.environment["PROFILE_ORIGIN"] ?? "http://127.0.0.1:35921" }

  private func reset(_ options: [String: Any]) async throws {
    var request = URLRequest(url: try #require(URL(string: origin + "/__reset")))
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: options)
    _ = try await URLSession.shared.data(for: request)
  }

  private func withRoom(_ use: (AccountStore, ConnectionProfile, RoomHub, RoomStore) async throws -> Void) async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "profile-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612010000", allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, cache: cache, reconnectGrace: .milliseconds(300), storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    let room = try #require(rooms.room)
    defer { room.endSession() }
    try await use(account, profile, rooms, room)
    await room.stop()
  }

  private func write(_ name: String, width: CGFloat, height: CGFloat, scheme: ColorScheme, to output: URL, wait: Int = 2, @ViewBuilder _ view: () -> some View) async throws {
    if let only = Self.environment["PROFILE_ONLY"], !only.split(separator: ",").contains(Substring(name)) { return }
    let host = NSHostingView(rootView: view().environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: -20000, y: 0, width: width, height: height)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<(wait * 10) { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    let image = try #require(Self.windowImage(window))
    let file = output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
  }
}
#endif
