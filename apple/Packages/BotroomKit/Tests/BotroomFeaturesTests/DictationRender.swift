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

@MainActor @Suite(.serialized) struct DictationRender {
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

  private actor QuietStream: LiveStream {
    func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void) {}
    func stop() {}
  }

  private enum Stage { case idle, asking, recording, transcribing, done, refused }

  private struct Shot {
    let name: String
    var control: [String: Any] = [:]
    var stage: Stage = .idle
    var words = ""
    var permission: MicrophonePermission = .granted
    var width: CGFloat = 1440
  }

  private static let sentence = "Please book the table for seven on Friday, and tell Sam we may be late."
  private static let shots: [Shot] = [
    Shot(name: "idle"),
    Shot(name: "listening", stage: .recording, words: "Hello."),
    Shot(name: "listening-narrow", stage: .recording, width: 760),
    Shot(name: "transcribing", control: ["delay": 30], stage: .transcribing),
    Shot(name: "words", control: ["words": sentence], stage: .done),
    Shot(name: "lost", control: ["lose": 1], stage: .done),
    Shot(name: "lost-narrow", control: ["lose": 1], stage: .done, width: 760),
    Shot(name: "limit", control: ["cap": true], stage: .done),
    Shot(name: "not-set-up", control: ["notSetUp": true], stage: .refused),
    Shot(name: "denied", stage: .refused, permission: .denied),
    Shot(name: "ask", stage: .asking, permission: .undetermined),
  ]

  @Test(.enabled(if: ProcessInfo.processInfo.environment["DICTATION_OUTPUT"] != nil))
  func writesTheRealMacWindowForEveryDictationState() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["DICTATION_OUTPUT"]))
    let origin = ProcessInfo.processInfo.environment["DICTATION_ORIGIN"] ?? "http://127.0.0.1:35961"
    let only = ProcessInfo.processInfo.environment["DICTATION_ONLY"]?.split(separator: ",").map(String.init)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      for shot in Self.shots where only?.contains(shot.name) ?? true { try await render(shot, scheme: scheme, origin: origin, output: output) }
    }
  }

  private func render(_ shot: Shot, scheme: ColorScheme, origin: String, output: URL) async throws {
    var request = URLRequest(url: URL(string: origin + "/__scenario")!)
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: shot.control)
    _ = try await URLSession.shared.data(for: request)
    setenv("BOTROOM_FIXTURE_OPEN", "bot:butler", 1)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "dictation-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612010000",
                               allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, cache: cache, reconnectGrace: .milliseconds(300),
                openStream: { address, cookie in LiveConnection(address: address, cookie: cookie) }, storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    defer { rooms.room?.endSession() }
    let host = NSHostingView(rootView: HomeView(store: account, profile: profile, rooms: rooms)
      .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: -20000, y: 0, width: shot.width, height: 900)
    let window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.titlebarAppearsTransparent = true
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    try await settle(host, seconds: 3)
    let composer = try #require(rooms.room).composer(forBot: "butler")
    composer.draft = shot.words
    let room = try #require(rooms.room)
    let dictation = room.voicePreferences.dictation
    let recording = URL(filePath: try #require(ProcessInfo.processInfo.environment["DICTATION_RECORDING"]))
    dictation.useRecorder(DictationRecorder(input: FixtureInput(file: recording, permission: shot.permission), folder: directory.appending(path: "dictation")))
    let draft = DictationDraft(composer, room)
    if shot.stage != .idle { dictation.toggle(draft) }
    try await settle(host, seconds: 2)
    if shot.stage == .transcribing || shot.stage == .done { dictation.toggle(draft) }
    try await settle(host, seconds: 2)
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    let image = try #require(rep.cgImage)
    let file = output.appending(path: "mac-\(shot.name)-\(scheme == .dark ? "dark" : "light").png")
    let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    dictation.cancel()
    composer.invalidate()
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["DICTATION_OUTPUT"] != nil))
  func writesTheMacVoiceSettings() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["DICTATION_OUTPUT"]))
    let origin = ProcessInfo.processInfo.environment["DICTATION_ORIGIN"] ?? "http://127.0.0.1:35961"
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    for scheme in [ColorScheme.light, .dark] {
      let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture", name: "Alex", email: "alex@example.com")), cookie: "fixture", onSignedOut: {})
      let host = NSHostingView(rootView: VoicePreferencesView(room: room).environment(\.colorScheme, scheme).tint(Palette.primary))
      let window = NSWindow(contentRect: NSRect(x: -20000, y: 0, width: 460, height: 860), styleMask: [.titled], backing: .buffered, defer: false)
      window.contentView = host
      window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
      window.orderFront(nil)
      defer { window.orderOut(nil); window.contentView = nil }
      try await settle(host, seconds: 2)
      let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: rep)
      try #require(rep.representation(using: .png, properties: [:])).write(to: output.appending(path: "mac-settings-\(scheme == .dark ? "dark" : "light").png"))
    }
  }

  private func settle(_ host: NSView, seconds: Int) async throws {
    for _ in 0..<(seconds * 10) { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }
}
#endif
