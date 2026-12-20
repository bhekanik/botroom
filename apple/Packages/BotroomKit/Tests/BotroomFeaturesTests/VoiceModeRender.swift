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

@MainActor @Suite(.serialized) struct VoiceModeRender {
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

  private struct Shot {
    let name: String
    var state = VoiceSessionState()
    var asking = false
    var notice: DictationNotice?
    var cap: String?
    var width: CGFloat = 1440
  }

  private static func state(_ phase: VoicePhase, mic: VoiceMic = .closed, heard: Bool = false, paused: VoicePauseReason? = nil, interruptible: Bool = true) -> VoiceSessionState {
    var state = VoiceSessionState()
    state.phase = phase
    state.mic = mic
    state.heard = heard
    state.paused = paused
    state.interruptible = interruptible
    return state
  }

  private static let shots: [Shot] = [
    Shot(name: "voice-idle"),
    Shot(name: "voice-ask", asking: true),
    Shot(name: "voice-waiting", state: state(.listening, mic: .opening)),
    Shot(name: "voice-listening", state: state(.listening, mic: .live)),
    Shot(name: "voice-heard", state: state(.listening, mic: .live, heard: true), cap: "warning"),
    Shot(name: "voice-heard-narrow", state: state(.listening, mic: .live, heard: true), width: 760),
    Shot(name: "voice-transcribing", state: state(.transcribing)),
    Shot(name: "voice-working", state: state(.thinking, mic: .live)),
    Shot(name: "voice-speaking", state: state(.speaking, mic: .live)),
    Shot(name: "voice-speaking-narrow", state: state(.speaking, mic: .live), width: 760),
    Shot(name: "voice-paused", state: state(.paused, paused: .typing)),
    Shot(name: "voice-background", state: state(.paused, paused: .hidden)),
    Shot(name: "voice-stopped", notice: DictationNotice(message: "Voice mode stopped: nothing heard for 30 seconds.")),
    Shot(name: "voice-not-set-up", notice: DictationNotice(message: "Voice mode needs Groq Whisper set up. Add your Groq key first. Open Settings → Tools → Voice.", action: .voiceSettings)),
  ]

  @Test(.enabled(if: ProcessInfo.processInfo.environment["VOICE_OUTPUT"] != nil))
  func writesTheRealMacWindowForEveryVoiceModeState() async throws {
    Typography.registerFonts()
    NSApplication.shared.setActivationPolicy(.accessory)
    let output = URL(filePath: try #require(ProcessInfo.processInfo.environment["VOICE_OUTPUT"]))
    let origin = ProcessInfo.processInfo.environment["VOICE_ORIGIN"] ?? "http://127.0.0.1:35961"
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    for scheme in [ColorScheme.light, .dark] {
      for shot in Self.shots { try await render(shot, scheme: scheme, origin: origin, output: output) }
    }
  }

  private func render(_ shot: Shot, scheme: ColorScheme, origin: String, output: URL) async throws {
    var request = URLRequest(url: URL(string: origin + "/__scenario")!)
    request.httpMethod = "POST"
    request.httpBody = Data("{}".utf8)
    _ = try await URLSession.shared.data(for: request)
    setenv("BOTROOM_FIXTURE_OPEN", "bot:butler", 1)
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(origin, allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "voice-\(UUID().uuidString)", name: "Alex Morgan", email: "design@example.com"))
    let cache = RosterCache(base: directory)
    let account = AccountStore(auth: AuthClient(), vault: Vault(), profiles: Profiles(profile: profile), currentBuild: "202612010000",
                               allowLoopbackHTTP: true, rosterCache: cache)
    await account.launch()
    let rooms = RoomHub(account: account) { profile, cookie in
      RoomStore(profile: profile, cookie: cookie, cache: cache, reconnectGrace: .milliseconds(300),
                openStream: { _, _ in QuietStream() }, storageBase: directory, onSignedOut: {})
    }
    await rooms.sync()
    defer { rooms.room?.endSession() }
    let preferences = TestPreferences()
    defer { preferences.remove() }
    let host = NSHostingView(rootView: HomeView(store: account, profile: profile, rooms: rooms)
      .environment(\.colorScheme, scheme).environment(\.appReduceMotion, true).defaultAppStorage(preferences.store)
      .foregroundStyle(Palette.foreground).tint(Palette.primary))
    let frame = NSRect(x: 0, y: 0, width: shot.width, height: 900)
    let window = OffscreenWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.contentView = host
    window.appearance = NSAppearance(named: scheme == .dark ? .darkAqua : .aqua)
    window.titlebarAppearsTransparent = true
    window.setFrame(frame, display: true)
    window.orderFront(nil)
    defer { window.orderOut(nil); window.contentView = nil }
    try await settle(host, seconds: 3)
    let room = try #require(rooms.room)
    room.voicePreferences.voiceMode.show(shot.state, key: "bot:butler", asking: shot.asking, notice: shot.notice, capState: shot.cap, destination: "Groq Whisper")
    try await settle(host, seconds: 2)
    let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: rep)
    try #require(rep.representation(using: .png, properties: [:])).write(to: output.appending(path: "mac-\(shot.name)-\(scheme == .dark ? "dark" : "light").png"))
    room.voicePreferences.voiceMode.show(VoiceSessionState(), key: "bot:butler")
  }

  private func settle(_ host: NSView, seconds: Int) async throws {
    for _ in 0..<(seconds * 10) { try await Task.sleep(for: .milliseconds(100)); host.layoutSubtreeIfNeeded() }
  }
}
#endif
