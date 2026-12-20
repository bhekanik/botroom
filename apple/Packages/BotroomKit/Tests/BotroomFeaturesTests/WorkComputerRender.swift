#if os(macOS)
import AppKit
import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct WorkComputerRender {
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
  private var origin: String { Self.environment["WORK_ORIGIN"] ?? "http://127.0.0.1:36012" }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["WORK_OUTPUT"] != nil))
  func writesTheMacTabsAndSheets() async throws {
    Typography.registerFonts()
    let output = URL(filePath: try #require(Self.environment["WORK_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    setenv("BOTROOM_FIXTURE_OPEN", "bot:planner", 1)
    defer { unsetenv("BOTROOM_FIXTURE_OPEN"); unsetenv("BOTROOM_FIXTURE_PROFILETAB") }
    for scheme in [ColorScheme.light, .dark] {
      try await reset([:])
      try await withRoom { account, profile, rooms, room in
        for tab in ["details", "work", "requests", "computer"] { try await window(tab, tab, 1500, account, profile, rooms, scheme, output) }
        try await reset(["cloud": "bot"])
        try await window("computer-bot", "computer", 1500, account, profile, rooms, scheme, output)
        try await reset(["cloud": "mine"])
        try await window("computer-mine", "computer", 1500, account, profile, rooms, scheme, output)
        let work = room.botProfiles.work(forBot: "planner"), computer = room.botProfiles.computer(forBot: "planner")
        await work.refresh()
        await computer.refresh()
        let schedule = try #require(work.value?.schedules.first), watch = try #require(work.value?.watches.first), mine = try #require(computer.value?.cloud?.mine)
        let address = profile.address
        try await write("schedule-new", width: 460, height: 620, scheme: scheme, to: output) { WorkSheetView(sheet: .newSchedule, name: "Planner", store: work, zone: "Europe/London") }
        try await write("schedule-edit", width: 460, height: 620, scheme: scheme, to: output) { WorkSheetView(sheet: .schedule(schedule), name: "Planner", store: work, zone: "Europe/London") }
        try await write("standing", width: 460, height: 380, scheme: scheme, to: output) { WorkSheetView(sheet: .standing(watch), name: "Planner", store: work, zone: nil) }
        for (name, sheet, height) in [("run", ComputerSheet.run, 600.0), ("clean", .clean, 400), ("details-sheet", .details, 380), ("release", .release(mine), 400), ("shell", .control(.shell, mine), 420), ("takeover", .takeOver(mine), 260)] {
          try await write("sheet-\(name)", width: 460, height: height, scheme: scheme, to: output) { ComputerSheetView(sheet: sheet, name: "Planner", store: computer, address: address) }
        }
      }
      try await reset(["empty": true])
      try await withRoom { account, profile, rooms, _ in
        for tab in ["work", "requests", "computer"] { try await window("empty-\(tab)", tab, 820, account, profile, rooms, scheme, output) }
      }
    }
  }

  private func window(_ name: String, _ tab: String, _ height: CGFloat, _ account: AccountStore, _ profile: ConnectionProfile, _ rooms: RoomHub, _ scheme: ColorScheme, _ output: URL) async throws {
    setenv("BOTROOM_FIXTURE_PROFILETAB", tab, 1)
    try await write("window-\(name)", width: 1280, height: height, scheme: scheme, to: output, wait: 4) { HomeView(store: account, profile: profile, rooms: rooms) }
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
    let profile = ConnectionProfile(address: address, account: Account(id: "work-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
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
    if let only = Self.environment["WORK_ONLY"], !only.split(separator: ",").contains(Substring(name)) { return }
    let preferences = TestPreferences()
    defer { preferences.remove() }
    preferences.store.set(true, forKey: "profile.panelOpen")
    let host = NSHostingView(rootView: view().defaultAppStorage(preferences.store).environment(\.colorScheme, scheme).environment(\.appReduceMotion, true).environment(\.scenePhase, .active)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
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
    try picture.write(to: output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png"))
  }
}
#endif
