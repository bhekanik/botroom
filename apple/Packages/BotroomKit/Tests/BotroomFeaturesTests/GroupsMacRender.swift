#if DEBUG && os(macOS)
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

@MainActor @Suite(.serialized) struct GroupsMacRender {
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

  private static let origin = ProcessInfo.processInfo.environment["GROUPS_ORIGIN"] ?? "http://127.0.0.1:35931"

  @Test(.enabled(if: ProcessInfo.processInfo.environment["GROUPS_OUTPUT"] != nil))
  func writesTheRealMacWindowForEveryGroupState() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["GROUPS_OUTPUT"]))
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      try await scenario(["closing": true])
      try await home("conversation", group: "weekend", panel: false, scheme: scheme, output: output)
      try await home("panel", group: "weekend", panel: true, scheme: scheme, output: output)
      try await home("panel-narrow", group: "weekend", panel: true, width: 900, scheme: scheme, output: output)
      try await scenario(["archived": true])
      try await home("tidied", group: "weekend", panel: true, scheme: scheme, output: output)
      try await scenario([:])
      try await sheets(scheme: scheme, output: output)
    }
  }

  private func scenario(_ control: [String: Any]) async throws {
    var request = URLRequest(url: URL(string: Self.origin + "/__scenario")!)
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: control)
    _ = try await URLSession.shared.data(for: request)
  }

  private func makeRoom(_ directory: URL) async throws -> (AccountStore, ConnectionProfile, RoomHub) {
    let address = try BotroomAddress.parse(Self.origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "groups-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612010000",
                               allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, cache: cache, openStream: { LiveConnection(address: $0, cookie: $1) }, storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    return (account, profile, rooms)
  }

  private func home(_ name: String, group: String, panel: Bool, width: CGFloat = 1440, scheme: ColorScheme, output: URL) async throws {
    setenv("BOTROOM_FIXTURE_GROUP", group, 1)
    if panel { setenv("BOTROOM_FIXTURE_GROUPPANEL", "1", 1) } else { unsetenv("BOTROOM_FIXTURE_GROUPPANEL") }
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let (account, profile, rooms) = try await makeRoom(directory)
    defer { rooms.room?.endSession() }
    try await shoot(HomeView(store: account, profile: profile, rooms: rooms), name: name, size: NSSize(width: width, height: 900), scheme: scheme, output: output)
  }

  private func sheets(scheme: ColorScheme, output: URL) async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let (_, _, rooms) = try await makeRoom(directory)
    defer { rooms.room?.endSession() }
    let room = try #require(rooms.room)
    await room.start()
    await room.groups.read()
    let store = room.groups.startNewGroup()
    await store.refresh()
    try await shoot(NewGroupSheet(store: store, room: room, close: {}, open: { _ in }), name: "new-empty", size: NSSize(width: 480, height: 640), scheme: scheme, output: output)
    store.togglePerson("account:naledi")
    store.toggleBot("pa")
    store.text = "What should we cook on Saturday?"
    try await shoot(NewGroupSheet(store: store, room: room, close: {}, open: { _ in }), name: "new-ready", size: NSSize(width: 480, height: 640), scheme: scheme, output: output)
    let changes = room.groups.changes(for: "weekend")
    let group = try #require(room.groups.summaries.first { $0.id == "weekend" })
    try await shoot(GroupPanel(group: group, room: room, changes: changes) {}, name: "panel-alone", size: NSSize(width: 340, height: 860), scheme: scheme, output: output)
    try await shoot(WhatBotSawSheet(groupId: "weekend", runId: "run-4", room: room, calendar: .current), name: "saw", size: NSSize(width: 480, height: 600), scheme: scheme, output: output)
  }

  private func shoot(_ view: some View, name: String, size: NSSize, scheme: ColorScheme, output: URL) async throws {
    let host = NSHostingView(rootView: view.environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: -20000, y: 0, width: size.width, height: size.height)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.titlebarAppearsTransparent = true
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    for _ in 0..<40 { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
    if ProcessInfo.processInfo.environment["GROUPS_WINDOW_CAPTURE"] != nil {
      let process = Process()
      process.executableURL = URL(filePath: "/usr/sbin/screencapture")
      process.arguments = ["-x", "-o", "-l\(window.windowNumber)", output.appending(path: "window-\(name)-\(scheme == .dark ? "dark" : "light").png").path]
      try process.run()
      process.waitUntilExit()
    }
    let whole = window.contentView?.superview ?? host
    let rep = try #require(whole.bitmapImageRepForCachingDisplay(in: whole.bounds))
    whole.cacheDisplay(in: whole.bounds, to: rep)
    let file = output.appending(path: "mac-\(name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, try #require(rep.cgImage), nil)
    #expect(CGImageDestinationFinalize(destination))
  }
}
#endif
