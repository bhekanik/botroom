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

@MainActor @Suite(.serialized) struct AnswerCardsRender {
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

  private actor DroppedStream: LiveStream {
    func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) { Task { await onSignal(.dropped) } }
    func stop() {}
  }

  private actor QuietStream: LiveStream {
    func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
    func stop() {}
  }

  private struct Shot {
    let name: String
    let scenario: String
    let open: String
    var delay = 0
    var press: String?
    var held = false
    var arriving = false
  }

  private static let shots: [Shot] = [
    Shot(name: "send-arriving", scenario: "send-none", open: "bot:butler", arriving: true),
    Shot(name: "send-pending", scenario: "send-pending", open: "bot:butler"),
    Shot(name: "send-long", scenario: "send-long", open: "bot:butler"),
    Shot(name: "send-busy", scenario: "send-pending", open: "bot:butler", delay: 40, press: "allow"),
    Shot(name: "send-held", scenario: "send-pending", open: "bot:butler", held: true),
    Shot(name: "shell-pending", scenario: "shell-pending", open: "bot:dev"),
    Shot(name: "allowed-once", scenario: "allowed-once", open: "bot:butler"),
    Shot(name: "grant-settled", scenario: "grant-settled", open: "bot:dev"),
    Shot(name: "denied", scenario: "denied", open: "bot:butler"),
    Shot(name: "expired", scenario: "expired", open: "bot:butler"),
    Shot(name: "question-pending", scenario: "question-pending", open: "bot:pa"),
    Shot(name: "question-step", scenario: "question-step", open: "bot:pa"),
    Shot(name: "question-settled", scenario: "question-settled", open: "bot:pa"),
    Shot(name: "question-held", scenario: "question-pending", open: "bot:pa", held: true),
    Shot(name: "setting-pending", scenario: "setting-pending", open: "bot:pa"),
    Shot(name: "schedule-pending", scenario: "schedule-pending", open: "bot:pa"),
    Shot(name: "schedule-watch", scenario: "schedule-watch", open: "bot:pa"),
    Shot(name: "schedule-passed", scenario: "schedule-passed", open: "bot:pa"),
    Shot(name: "change-pending", scenario: "change-pending", open: "bot:pa"),
    Shot(name: "change-stale", scenario: "change-stale", open: "bot:pa"),
    Shot(name: "skill-pending", scenario: "skill-pending", open: "bot:pa"),
    Shot(name: "skill-update", scenario: "skill-update", open: "bot:pa"),
    Shot(name: "skill-saved", scenario: "skill-saved", open: "bot:pa"),
    Shot(name: "knowledge-pending", scenario: "knowledge-pending", open: "bot:pa"),
    Shot(name: "rule-pending", scenario: "rule-pending", open: "bot:pa"),
    Shot(name: "preference-pending", scenario: "preference-pending", open: "bot:pa"),
    Shot(name: "preference-denied", scenario: "preference-denied", open: "bot:pa"),
    Shot(name: "sheet-pending", scenario: "sheet-pending", open: "bot:pa"),
    Shot(name: "sheet-check", scenario: "sheet-check", open: "bot:pa"),
    Shot(name: "sheet-failed", scenario: "sheet-failed", open: "bot:pa"),
  ] + ["plan-pending", "plan-late", "plan-granted", "goal-pending", "goal-limit", "access-pending", "fill-pending", "narrow-pending", "reach-pending", "reach-granted", "grant-read", "grant-send",
       "credential-pending", "credential-grant", "credential-saved"].map { Shot(name: $0, scenario: $0, open: "bot:pa") }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["ANSWER_CARDS_OUTPUT"] != nil))
  func writesTheRealMacWindowForEveryCardState() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["ANSWER_CARDS_OUTPUT"]))
    let origin = ProcessInfo.processInfo.environment["ANSWER_CARDS_ORIGIN"] ?? "http://127.0.0.1:35851"
    let only = ProcessInfo.processInfo.environment["ANSWER_CARDS_ONLY"]?.split(separator: ",").map(String.init)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      for shot in Self.shots where only?.contains(shot.name) ?? true {
        try await post(origin, shot.arriving ? "send-none" : shot.scenario, delay: shot.delay)
        try await render(shot, scheme: scheme, origin: origin, output: output)
      }
    }
  }

  private func post(_ origin: String, _ name: String, delay: Int = 0) async throws {
    var request = URLRequest(url: URL(string: origin + "/__scenario")!)
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["name": name, "delay": delay])
    _ = try await URLSession.shared.data(for: request)
  }

  private func render(_ shot: Shot, scheme: ColorScheme, origin: String, output: URL) async throws {
    setenv("BOTROOM_FIXTURE_OPEN", shot.open, 1)
    if let press = shot.press { setenv("BOTROOM_FIXTURE_PRESS", press, 1) } else { unsetenv("BOTROOM_FIXTURE_PRESS") }
    if shot.arriving { setenv("BOTROOM_FIXTURE_HOLD-ARRIVAL", "1", 1) } else { unsetenv("BOTROOM_FIXTURE_HOLD-ARRIVAL") }
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "cards-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202611251200",
                               allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let held = shot.held
    let arriving = shot.arriving
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, cache: cache, reconnectGrace: .milliseconds(300),
                openStream: { address, cookie in
        if held { return DroppedStream() }
        return arriving ? LiveConnection(address: address, cookie: cookie) : QuietStream()
      }, storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    defer { rooms.room?.endSession() }
    let host = NSHostingView(rootView: HomeView(store: account, profile: profile, rooms: rooms)
      .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: -20000, y: 0, width: 1440, height: 900)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.titlebarAppearsTransparent = true
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    try await settle(host, seconds: shot.press != nil ? 5 : 4)
    if shot.arriving {
      try await post(origin, "send-pending")
      try await settle(host, seconds: 2)
    }
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let file = output.appending(path: "mac-\(shot.name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    print("Answer cards: \(file.path) \(image.width)x\(image.height)")
  }

  private func settle(_ host: NSView, seconds: Int) async throws {
    for _ in 0..<(seconds * 10) { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }
}
#endif
