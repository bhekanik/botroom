import Foundation
import Testing
@testable import BotroomCore

@MainActor private final class ReadOut: VoiceModeSpeech {
  var reading = false
  var problem: String?
  var said: [String] = []
  weak var store: VoiceModeStore?
  var key = ""
  private var task: Task<Void, Never>?

  func read(id: String, title: String, text: String, chatId: String?, route: any ReadAloudRoute) {
    reading = true
    said.append(text)
    task = Task {
      try? await route.speak(text, voice: nil, rate: 1)
      guard !Task.isCancelled else { return }
      reading = false
      store?.speechIdle(for: key)
    }
  }

  func pause() {}
  func resume() {}
  func stop() {
    task?.cancel()
    reading = false
  }
}

@MainActor @Suite(.enabled(if: ProcessInfo.processInfo.environment["BOTROOM_REAL_VOICE_ORIGIN"] != nil))
struct RealVoiceModeTests {
  @Test func aSpokenSentenceGoesThroughTheServersTranscriptionAndSendAndTheReplyIsRead() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_VOICE_ORIGIN"]), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    let live = Task { await room.start() }
    defer { live.cancel() }
    await room.voicePreferences.refresh()
    #expect(await room.voicePreferences.saveKey("groq", SecretText("gsk_\(String(repeating: "a", count: 40))")), "The fixture takes the web journey's Groq key.")
    await room.voicePreferences.refresh()
    #expect(room.voicePreferences.value?.dictation.voiceModeProblem == nil, "The fixture's speech-to-text must be ready.")
    let bot = try #require(room.bots.first { room.chatIds[$0.id] != nil })
    let chatId = try #require(room.chatIds[bot.id])
    let conversation = try #require(room.conversation(forBot: bot.id))
    await conversation.open()
    let composer = room.composer(forBot: bot.id)
    let audio = VoiceModeFixtureAudio([.silence(0.6), .file(VoiceClip.speech)], speed: 2)
    let store = room.voicePreferences.voiceMode
    store.makeAudio = { audio }
    let speech = ReadOut()
    speech.store = store
    speech.key = "bot:\(bot.id)"
    var sent: [String] = []
    store.attach(VoiceModeTarget(
      key: "bot:\(bot.id)", title: bot.name, chatId: { chatId }, replies: { VoiceReply.replies(conversation.window?.messages ?? []) },
      live: { conversation.window?.liveText }, busy: { composer.awaitingReply }, typing: { false },
      send: { text in
        sent.append(text)
        let before = composer.acceptedSendCount
        if let task = composer.ask(text, working: false) { await task.value }
        return composer.acceptedSendCount > before
      }, speech: speech))
    store.toggle("bot:\(bot.id)")
    let deadline = ContinuousClock.now + .seconds(60)
    while speech.said.isEmpty, ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(200))
      store.changed()
      if store.state.phase == .idle { break }
    }
    #expect(store.notice(for: "bot:\(bot.id)") == nil, "\(store.notice(for: "bot:\(bot.id)")?.message ?? "")")
    #expect(sent == ["Book the dentist for Tuesday."])
    #expect(conversation.window?.messages.contains { $0.speaker == .person && $0.text == "Book the dentist for Tuesday." } == true)
    let reply = try #require(speech.said.first, "The reply must be read.")
    #expect(reply.hasPrefix("Got it."))
    store.stop()
    #expect(store.state.phase == .idle)
  }
}
