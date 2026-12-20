#if os(macOS)
import AppKit
import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct ConversationLeftoversRender {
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

  @Test(.enabled(if: ProcessInfo.processInfo.environment["CONVERSATION_OUTPUT"] != nil))
  func writesTheMacWindowAndSheets() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(Self.environment["CONVERSATION_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      try await reset(["waiting": true])
      try await withRoom { account, profile, rooms, room in
        try await withFixture(["OPEN": "bot:planner"]) {
          try await write("conversation", width: 1280, height: 900, scheme: scheme, to: output, wait: 4) { HomeView(store: account, profile: profile, rooms: rooms) }
          await room.botProfiles.library(forBot: "planner").makePage(chatId: "chat-planner", callId: "card-1")
          try await write("conversation-page", width: 900, height: 700, scheme: scheme, to: output, wait: 4) { HomeView(store: account, profile: profile, rooms: rooms) }
          for (name, words) in [("ask", "@planner keep Saturday free"), ("ask-pick", "@"), ("former", "butler"), ("actions", "open settings"), ("results", "spring beds")] {
            try await withFixture(["SEARCH": words]) {
              try await write("palette-\(name)", width: 1000, height: 760, scheme: scheme, to: output, wait: 3) { HomeView(store: account, profile: profile, rooms: rooms) }
            }
          }
        }
        try await withFixture(["GROUP": "weekend"]) {
          try await write("group", width: 1000, height: 820, scheme: scheme, to: output, wait: 4) { HomeView(store: account, profile: profile, rooms: rooms) }
        }
        let files = try #require(room.conversationFiles(forBot: "planner"))
        try await write("files", width: 520, height: 480, scheme: scheme, to: output) { FilesSheet(store: files, deleted: { _ in }, add: {}) }
        try await write("source", width: 760, height: 500, scheme: scheme, to: output) {
          CardSourceSheet(source: CardSource(title: "Weekend", html: "<!doctype html>\n<h1>Weekend</h1>\n<p>Saturday: the train at 08:14.</p>", scripts: true)) {}
        }
        let chef = try #require(room.bots.first { $0.id == "chef" })
        try await write("review", width: 600, height: 560, scheme: scheme, to: output) { WaitingThreadSheet(thread: WaitingThread(botId: "chef", chatId: "thread-chef"), bot: chef, room: room, title: "Chef in Weekend") }
        try await write("timezone", width: 460, height: 420, scheme: scheme, to: output) { NavigationStack { TimezoneSettingsView(settings: room.timezonePreference) } }
        try await write("mentions", width: 320, height: 160, scheme: scheme, to: output) { GroupMentionMenu(matches: Array(room.bots.prefix(3)), active: 1) { _ in }.padding(16).background(Palette.background) }
        let player = MessageReadAloud()
        player.show("Planner")
        try await write("playback", width: 620, height: 90, scheme: scheme, to: output) {
          MessagePlaybackBar(player: player).frame(maxHeight: .infinity).background(Palette.background)
        }
      }
    }
  }

  private func withFixture(_ values: [String: String], _ use: () async throws -> Void) async throws {
    for (key, value) in values { setenv("BOTROOM_FIXTURE_\(key)", value, 1) }
    defer { for key in values.keys { unsetenv("BOTROOM_FIXTURE_\(key)") } }
    try await use()
  }

  private var origin: String { Self.environment["CONVERSATION_ORIGIN"] ?? "http://127.0.0.1:36015" }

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
    if let only = Self.environment["CONVERSATION_ONLY"], !only.split(separator: ",").contains(Substring(name)) { return }
    let preferences = TestPreferences()
    defer { preferences.remove() }
    let host = NSHostingView(rootView: view().defaultAppStorage(preferences.store).environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: -20000, y: 0, width: width, height: height)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<(wait * 10) { window.makeFirstResponder(nil); try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let picture = try #require(bitmap.representation(using: .png, properties: [:]))
    try picture.write(to: output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png"))
  }
}
#endif
