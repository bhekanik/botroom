#if os(macOS)
import AppKit
import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct DreamingRender {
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

  private static var environment: [String: String] { ProcessInfo.processInfo.environment }
  private var origin: String { Self.environment["DREAMING_ORIGIN"] ?? "http://127.0.0.1:36041" }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["DREAMING_OUTPUT"] != nil))
  func writesTheMacSectionAndSheets() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(Self.environment["DREAMING_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN"); unsetenv("BOTROOM_FIXTURE_PROFILETAB") }
    try await withRoom { account, profile, rooms, room in
      await room.read()
      let bot = try #require(room.bots.first { $0.name == "Researcher" } ?? room.bots.first)
      _ = try #require(await room.openChat(forBot: bot.id))
      let dream = room.botProfiles.dream(forBot: bot.id)
      await dream.refresh()
      if dream.value?.lastReport == nil {
        #expect(await dream.start() == .done)
        for _ in 0..<120 where dream.value?.lastReport == nil {
          try await Task.sleep(for: .milliseconds(250))
          await dream.refresh()
        }
      }
      setenv("BOTROOM_FIXTURE_OPEN", "bot:\(bot.id)", 1)
      setenv("BOTROOM_FIXTURE_PROFILETAB", "details", 1)
      let job = try #require(dream.value?.lastReport)
      for scheme in [ColorScheme.light, .dark] {
        try await write("window-details", width: 1280, height: 1500, scheme: scheme, to: output, wait: 4) { HomeView(store: account, profile: profile, rooms: rooms) }
        try await write("section", width: 380, height: 760, scheme: scheme, to: output) {
          Form { DreamSection(botId: bot.id, room: room, store: dream, close: {}) }.formStyle(.grouped)
        }
        try await write("sheet-nightly", width: 460, height: 560, scheme: scheme, to: output) { NightlyDreamSheet(store: dream) }
        if job.rollback?.available == true { try await write("sheet-undo", width: 420, height: 260, scheme: scheme, to: output) {
          ConfirmSheet(title: "Undo the \(job.notes) from this dream?",
                       message: "Notes it changed go back to how they were, and notes it added are removed. Dreaming carries on from where it stopped reading.",
                       confirm: "Undo this dream", destructive: false) { .dropped }
        } }
      }
    }
  }

  private func withRoom(_ use: (AccountStore, ConnectionProfile, RoomHub, RoomStore) async throws -> Void) async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test"))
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
    let preferences = TestPreferences()
    defer { preferences.remove() }
    preferences.store.set(true, forKey: "profile.panelOpen")
    let host = NSHostingView(rootView: view().defaultAppStorage(preferences.store).environment(\.colorScheme, scheme).environment(\.appReduceMotion, true).environment(\.scenePhase, .active)
      .foregroundStyle(Palette.foreground).tint(Palette.primary).background(Palette.background))
    let frame = NSRect(x: OffscreenWindow.origin.x, y: OffscreenWindow.origin.y, width: width, height: height)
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
    try picture.write(to: output.appending(path: "mac-dream-\(name)-\(scheme == .dark ? "dark" : "light").png"))
  }
}
#endif
