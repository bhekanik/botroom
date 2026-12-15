import Foundation
import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomFeatures
#if os(macOS)
import AppKit
#endif

@MainActor @Suite(.serialized) struct VoiceModeReadAloudTests {
  private struct Offline: HTTPClient {
    func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult { throw .unreachable }
  }

  private final class Speech: VoiceModeSpeech {
    func read(id: String, title: String, text: String, chatId: String?, route: any ReadAloudRoute) {}
    func pause() {}
    func resume() {}
    func stop() {}
    var reading: Bool { false }
    var problem: String? { nil }
  }

  private final class Owner {}

  private func room() throws -> RoomStore {
    let address = try BotroomAddress.parse("http://127.0.0.1:9", allowLoopbackHTTP: true)
    let profile = ConnectionProfile(address: address, account: Account(id: "voice-\(UUID().uuidString)", name: "Alex", email: "alex@example.com"))
    let room = RoomStore(profile: profile, cookie: "c", client: RosterClient(http: Offline()),
                         cache: RosterCache(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)), onSignedOut: {})
    let voiceMode = room.voicePreferences.voiceMode
    voiceMode.makeAudio = { VoiceModeFixtureAudio([.silence(30)]) }
    voiceMode.attach(VoiceModeTarget(key: "bot:pa", title: "PA", chatId: { "chat-1" }, replies: { [] }, live: { nil }, busy: { false },
                                     typing: { false }, send: { _ in true }, speech: Speech()))
    return room
  }

  @Test func listenAndAutomaticReadingDoNothingWhileVoiceModeRuns() throws {
    let room = try room()
    let player = MessageReadAloud()
    let owner = Owner()
    var idle = 0
    player.onIdle(owner) { idle += 1 }
    room.voicePreferences.voiceMode.toggle("bot:pa")
    #expect(room.voicePreferences.voiceMode.active)
    player.play("chat-1|m1", markdown: "The table is booked.", title: "PA", room: room, chatId: "chat-1")
    #expect(!player.state.isActive && player.state.error == nil, "the reply does not play outside voice mode's engine")
    #expect(idle == 0, "voice mode's own reading is not stopped")
    room.voicePreferences.voiceMode.stop()
  }

  @Test func startingVoiceModeStopsAListenThatIsPlaying() throws {
    let room = try room()
    let player = MessageReadAloud()
    player.play("chat-1|m1", markdown: "The table is booked.", title: "PA", room: room, chatId: "chat-1")
    #expect(player.state.isActive)
    room.voicePreferences.voiceMode.toggle("bot:pa")
    #expect(!player.state.isActive)
    room.voicePreferences.voiceMode.stop()
  }

  @Test func aViewThatLeavesClearsOnlyItsOwnIdleCallback() {
    let player = MessageReadAloud()
    let leaving = Owner(), arriving = Owner()
    var calls: [String] = []
    player.onIdle(leaving) { calls.append("leaving") }
    player.onIdle(arriving) { calls.append("arriving") }
    player.dropIdle(leaving)
    player.stop()
    #expect(calls == ["arriving"])
    player.dropIdle(arriving)
    player.stop()
    #expect(calls == ["arriving"])
  }

  #if os(macOS)
  @Test func onlyMinimisingTheConversationsOwnWindowEndsVoiceMode() throws {
    var minimised = 0
    let host = NSHostingView(rootView: Color.clear.frame(width: 100, height: 100).background { MinimiseWatch { minimised += 1 } })
    let mine = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 100, height: 100), styleMask: [.titled], backing: .buffered, defer: false)
    let other = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 100, height: 100), styleMask: [.titled], backing: .buffered, defer: false)
    mine.contentView = host
    host.layoutSubtreeIfNeeded()
    defer { mine.contentView = nil }
    NotificationCenter.default.post(name: NSWindow.didMiniaturizeNotification, object: other)
    #expect(minimised == 0)
    NotificationCenter.default.post(name: NSWindow.didMiniaturizeNotification, object: mine)
    #expect(minimised == 1)
  }
  #endif
}
