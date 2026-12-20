#if os(macOS)
import AppKit
import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct SafetyRender {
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
  private var origin: String { Self.environment["SAFETY_ORIGIN"] ?? "http://127.0.0.1:36011" }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["SAFETY_OUTPUT"] != nil))
  func writesTheMacScreens() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(Self.environment["SAFETY_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let preferences = TestPreferences()
    defer { preferences.remove() }
    preferences.store.set(true, forKey: "profile.panelOpen")
    for scheme in [ColorScheme.light, .dark] {
      let shot = Shot(scheme: scheme, output: output, preferences: preferences)
      try await reset(["nerd": true])
      try await withRoom { account, profile, rooms, room in
        let center = room.safety
        await center.policy.refresh()
        await center.trust.refresh()
        await center.vault.refresh()
        await room.viewSettings.refresh()
        let rule = try #require(center.policy.value?.policy?.rules.first), secret = try #require(center.vault.value?.secrets.first), revision = center.policy.value?.policy?.revision ?? 0
        try await write("settings", shot, height: 900) { NavigationStack { SettingsView(store: account, profile: profile, room: room) } }
        try await write("safety", shot, height: 2600) { NavigationStack { SettingsPlaceView(place: .safety, room: room) } }
        try await write("audit", shot, height: 1000) { NavigationStack { SafetyAuditView(center: center, nerd: true) } }
        try await write("secrets", shot, height: 620) { NavigationStack { SettingsPlaceView(place: .secrets, room: room) } }
        try await write("rule-new", shot, width: 520, height: 560) { RuleSheet(store: center.policy, rule: nil, botId: "", revision: revision) }
        try await write("rule-edit", shot, width: 520, height: 560) { RuleSheet(store: center.policy, rule: rule, botId: "", revision: revision) }
        try await write("rule-remove", shot, width: 420, height: 260) { SafetySheetContent(item: .removeRule(rule, revision: revision, words: "\(rule.summary). The built-in default applies again."), center: center) }
        try await write("review-off", shot, width: 420, height: 260) { SafetySheetContent(item: .reviewOff(revision: revision), center: center) }
        var draft = CapabilityDraft(botId: "planner")
        draft.destination = "council.example.org"
        try await write("grant-add", shot, width: 480, height: 640) { AddCapabilitySheet(trust: center.trust, policy: center.policy, draft: draft) }
        try await write("secret-add", shot, width: 480, height: 600) { AddSecretSheet(vault: center.vault) }
        try await write("secret-edit", shot, width: 480, height: 600) { EditSecretSheet(vault: center.vault, secret: secret) }
        try await write("secret-replace", shot, width: 480, height: 600) { ReplaceSecretSheet(vault: center.vault, secret: secret) }
        try await write("permissions", shot, width: 520, height: 560) { PermissionsSheet(botId: "planner", name: "Planner", room: room) }
        setenv("BOTROOM_FIXTURE_OPEN", "bot:planner", 1)
        for tab in ["details", "trust"] {
          setenv("BOTROOM_FIXTURE_PROFILETAB", tab, 1)
          try await write("window-\(tab)", shot, width: 1280, height: 1000, wait: 5) { HomeView(store: account, profile: profile, rooms: rooms) }
        }
      }
      try await reset(["card": "exact"])
      try await withRoom { account, profile, rooms, room in
        try await write("window-always", shot, width: 1280, height: 820, wait: 5) { HomeView(store: account, profile: profile, rooms: rooms) }
        let card = try #require(room.cards(chatId: "chat-planner").cards.first), exact = try #require(card.alwaysAllow)
        try await write("always-sheet", shot, width: 480, height: 380) { AlwaysAllowSheet(command: exact, busy: false, held: false, notice: nil) {} }
      }
      unsetenv("BOTROOM_FIXTURE_OPEN")
      unsetenv("BOTROOM_FIXTURE_PROFILETAB")
      try await reset(["empty": true, "owner": false])
      try await withRoom { _, _, _, room in
        try await write("safety-empty", shot, width: 460, height: 900, wait: 3) { NavigationStack { SettingsPlaceView(place: .safety, room: room) } }
        try await write("secrets-empty", shot, width: 460, height: 420, wait: 3) { NavigationStack { SettingsPlaceView(place: .secrets, room: room) } }
      }
    }
  }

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

  private struct Shot {
    let scheme: ColorScheme
    let output: URL
    let preferences: TestPreferences
  }

  private func write(_ name: String, _ shot: Shot, width: CGFloat = 460, height: CGFloat, wait: Int = 2, @ViewBuilder _ view: () -> some View) async throws {
    if let only = Self.environment["SAFETY_ONLY"], !only.split(separator: ",").contains(Substring(name)) { return }
    let host = NSHostingView(rootView: view().environment(\.colorScheme, shot.scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary).defaultAppStorage(shot.preferences.store))
    let frame = NSRect(x: 0, y: 0, width: width, height: height)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    host.sceneBridgingOptions = .all
    window.contentView = host
    window.appearance = NSAppearance(named: shot.scheme == .dark ? .darkAqua : .aqua)
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<(wait * 10) { window.makeFirstResponder(nil); try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let picture = try #require(bitmap.representation(using: .png, properties: [:]))
    try picture.write(to: shot.output.appending(path: "mac-\(name)-\(shot.scheme == .dark ? "dark" : "light").png"))
  }
}
#endif
