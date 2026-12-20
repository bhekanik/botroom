#if os(macOS)
import AppKit
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
import WebKit
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFaces
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct MemoryLibraryRender {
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

  @Test(.enabled(if: ProcessInfo.processInfo.environment["LIBRARY_OUTPUT"] != nil))
  func writesTheMacTabsAndSheets() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(Self.environment["LIBRARY_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let held = UserDefaults.standard.object(forKey: "profile.panelOpen")
    UserDefaults.standard.set(true, forKey: "profile.panelOpen")
    defer { UserDefaults.standard.set(held, forKey: "profile.panelOpen") }
    for scheme in [ColorScheme.light, .dark] {
      try await reset([:])
      try await withRoom { account, profile, rooms, room in
        setenv("BOTROOM_FIXTURE_OPEN", "bot:planner", 1)
        let home = HomeView(store: account, profile: profile, rooms: rooms)
        for tab in ["details", "memory", "library"] {
          setenv("BOTROOM_FIXTURE_PROFILETAB", tab, 1)
          try await write("window-\(tab)", width: 1280, height: 820, scheme: scheme, to: output, wait: 4) { home }
        }
        unsetenv("BOTROOM_FIXTURE_PROFILETAB")
        let memory = room.botProfiles.memory(forBot: "planner"), library = room.botProfiles.library(forBot: "planner")
        await memory.refresh()
        await library.refresh()
        let note = try #require(memory.value?.notes.first), item = try #require(library.items?.first { $0.kind == .link }), page = try #require(library.pages?.shown.first)
        let bot = try #require(room.bots.first { $0.id == "planner" })
        try await write("note-row", width: 340, height: 420, scheme: scheme, to: output) {
          Form { NoteRow(note: note, busy: false, edit: {}, share: {}, supersede: {}, forget: {}, open: true) }.formStyle(.grouped).scrollContentBackground(.hidden).background(Palette.background)
        }
        try await write("note-edit", width: 460, height: 560, scheme: scheme, to: output) { NoteSheet(name: "Planner", store: memory, note: note, chat: "chat-planner") }
        try await write("supersede", width: 460, height: 360, scheme: scheme, to: output) { SupersedeSheet(store: memory, note: note, chat: "chat-planner") }
        try await write("restore", width: 460, height: 480, scheme: scheme, to: output) { RestoreSheet(store: memory, chat: "chat-planner") }
        try await write("forget", width: 420, height: 300, scheme: scheme, to: output) { MemorySheetView(sheet: .forget(note, "chat-planner"), name: "Planner", store: memory) }
        try await write("delete-request", width: 420, height: 300, scheme: scheme, to: output) { LibrarySheetView(sheet: .deleteRequest(item), name: "Planner", store: library) }
        try await write("delete-page", width: 420, height: 300, scheme: scheme, to: output) { LibrarySheetView(sheet: .deletePage(page), name: "Planner", store: library) }
        try await write("page", width: 920, height: 680, scheme: scheme, to: output, wait: 4) { OutputSheet(output: .page(id: page.id, title: page.title), bot: bot, outputs: room.botProfiles.outputs) }
        try await write("card", width: 920, height: 680, scheme: scheme, to: output, wait: 4) { OutputSheet(output: .card(chatId: "chat-planner", callId: "card-1", title: "Train times"), bot: bot, outputs: room.botProfiles.outputs) }
      }
      try await reset(["empty": true])
      try await withRoom { account, profile, rooms, _ in
        for tab in ["memory", "library"] {
          setenv("BOTROOM_FIXTURE_PROFILETAB", tab, 1)
          try await write("empty-\(tab)", width: 1280, height: 820, scheme: scheme, to: output, wait: 4) { HomeView(store: account, profile: profile, rooms: rooms) }
        }
        unsetenv("BOTROOM_FIXTURE_PROFILETAB")
      }
    }
  }

  private static func web(in view: NSView) -> WKWebView? {
    if let found = view as? WKWebView { return found }
    for child in view.subviews { if let found = web(in: child) { return found } }
    return nil
  }

  private var origin: String { Self.environment["LIBRARY_ORIGIN"] ?? "http://127.0.0.1:35981" }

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
    if let only = Self.environment["LIBRARY_ONLY"], !only.split(separator: ",").contains(Substring(name)) { return }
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
    for _ in 0..<(wait * 10) { window.makeFirstResponder(nil); try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    if let web = Self.web(in: host) {
      let picture = try await web.takeSnapshot(configuration: nil)
      let bitmap = try #require(picture.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?.representation(using: .png, properties: [:]))
      try bitmap.write(to: output.appending(path: "mac-\(name)-web-\(scheme == .dark ? "dark" : "light").png"))
    }
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let picture = try #require(bitmap.representation(using: .png, properties: [:]))
    try picture.write(to: output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png"))
  }
}
#endif
