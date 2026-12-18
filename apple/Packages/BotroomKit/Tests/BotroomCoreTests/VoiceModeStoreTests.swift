import AVFoundation
import BotroomContract
import Foundation
import Testing
@testable import BotroomCore

private actor TranscriptionServer: HTTPClient {
  private(set) var requests: [URLRequest] = []
  let words: String
  init(words: String) { self.words = words }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    return HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"text":"\#(words)","seconds":2.6,"provider":"groq","cap":"ok"},"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8))
  }
}

@MainActor private final class Speech: VoiceModeSpeech {
  var reading = false
  var problem: String?
  var said: [String] = []
  weak var store: VoiceModeStore?
  var key = "bot:pa"
  private var task: Task<Void, Never>?

  func read(id: String, title: String, text: String, chatId: String?, route: any ReadAloudRoute) {
    stop()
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
    task = nil
    let was = reading
    reading = false
    if was { store?.speechIdle(for: key) }
  }
}

@MainActor private final class Conversation {
  var replies: [VoiceReply] = [VoiceReply(key: "old", text: "An older answer.")]
  var busy = false
  var draft = ""
  var sent: [String] = []
  let speech = Speech()

  func target() -> VoiceModeTarget {
    VoiceModeTarget(key: "bot:pa", title: "PA", chatId: { "chat-1" }, replies: { self.replies }, live: { nil }, busy: { self.busy },
                    typing: { !self.draft.isEmpty }, send: { self.sent.append($0); return true }, speech: speech)
  }
}

private final class RealtimeTestAudio: VoiceModeAudio, @unchecked Sendable {
  private let lock = NSLock()
  var permission: MicrophonePermission = .granted
  var supportsRealtimeStreaming: Bool { true }
  private(set) var openedCount = 0
  private(set) var listening = false
  private(set) var closedCount = 0

  func requestPermission() async -> Bool { true }
  func open(capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void, ended: @escaping @Sendable (VoiceAudioEnd) -> Void) async throws(DictationRecorderFailure) {
    lock.withLock { openedCount += 1 }
  }
  func listen(_ on: Bool) { lock.withLock { listening = on } }
  func close() { lock.withLock { closedCount += 1; listening = false } }
  func play(_ data: Data, rate: Double) async throws(ReadAloudFailure) {}
  func speak(_ text: String, voice: String?, rate: Double) async throws(ReadAloudFailure) {}
  func pausePlayback() {}
  func resumePlayback() {}
  func stopPlayback() {}
  func setRate(_ rate: Double) {}
}

private final class FakeRealtimeTransport: RealtimeCallTransport, @unchecked Sendable {
  private let lock = NSLock()
  let chatId: String
  let handlers: RealtimeCallClient.Handlers
  private(set) var started = false
  private(set) var closed = false
  private(set) var muteChanges: [Bool] = []

  init(chatId: String, handlers: RealtimeCallClient.Handlers) {
    self.chatId = chatId
    self.handlers = handlers
  }

  func start() {
    lock.withLock { started = true }
    handlers.onReady("fish-realtime", "realtime-1-mini", "voice", 24_000)
  }

  func sendMicBuffer(_ buffer: AVAudioPCMBuffer) -> Double { 0 }
  func setMuted(_ on: Bool) { lock.withLock { muteChanges.append(on) } }
  func commit() {}
  func bargeIn() {}
  func close() { lock.withLock { closed = true } }
}

private func voice(sttReady: Bool = true, cap: String = "ok", callEngine: String = "call-auto") -> VoicePreferences? {
  let tts = #"{"id":"browser","kind":"tts","label":"Device voice","price":"Free","privacy":{"status":"no-processor","note":"On this device."},"ownerOnly":false,"selfHosted":false,"builtIn":true,"optionalCredential":false,"deprecation":null,"caveat":null,"languages":null,"credential":null,"credentialLabel":null,"tokenHelp":null,"fields":[],"setup":{"steps":[],"cost":"Free"},"state":"ready","reason":null,"config":{},"isDefault":true,"isFallback":false}"#
  let stt = #"{"id":"groq","kind":"stt","label":"Groq Whisper (whisper-large-v3-turbo)","price":"Paid","privacy":{"status":"dpa","note":""},"ownerOnly":false,"selfHosted":false,"builtIn":false,"optionalCredential":false,"deprecation":null,"caveat":null,"languages":null,"credential":"groq","credentialLabel":"Groq key","tokenHelp":null,"fields":[],"setup":{"steps":[],"cost":"Paid"},"state":"ready","reason":null,"config":{},"isDefault":true,"isFallback":false}"#
  let ready = sttReady ? #"{"provider":"groq","ok":true,"state":"ready","reason":null}"# : #"{"provider":"groq","ok":false,"state":"not-set-up","reason":"Add a key."}"#
  let json = #"{"storage":true,"premiumAllowed":true,"sttProvider":"groq","ttsEngine":"browser","callEngine":"\#(callEngine)","sttFallback":null,"ttsFallback":null,"callFallback":"call-cascade","language":"auto","voice":"aura","speed":1,"autoRead":false,"voices":[],"languages":[],"providers":[\#(tts),\#(stt)],"keys":{},"ready":{"stt":\#(ready),"tts":{"provider":"browser","ok":true,"state":"ready","reason":null},"call":{"provider":"call-auto","ok":true,"state":"ready","reason":null}},"limits":{"maxRecordingSeconds":120,"maxSpeakChars":1800},"cap":{"capMicros":1000000,"spentMicros":900000,"state":"\#(cap)"}}"#
  return (try? JSONDecoder().decode(Components.Schemas.Voice.self, from: Data(json.utf8))).flatMap(VoicePreferences.init)
}

private final class EndingAudio: VoiceModeAudio, @unchecked Sendable {
  private let inner = VoiceModeFixtureAudio([.silence(30)])
  private let lock = NSLock()
  private var ended: (@Sendable (VoiceAudioEnd) -> Void)?

  var permission: MicrophonePermission { inner.permission }
  func requestPermission() async -> Bool { await inner.requestPermission() }

  func open(capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void, ended: @escaping @Sendable (VoiceAudioEnd) -> Void) async throws(DictationRecorderFailure) {
    lock.withLock { self.ended = ended }
    try await inner.open(capture: capture, ended: ended)
  }

  func end(_ end: VoiceAudioEnd) { lock.withLock { ended }?(end) }
  func listen(_ on: Bool) { inner.listen(on) }
  func close() { inner.close() }
  func play(_ data: Data, rate: Double) async throws(ReadAloudFailure) { try await inner.play(data, rate: rate) }
  func speak(_ text: String, voice: String?, rate: Double) async throws(ReadAloudFailure) { try await inner.speak(text, voice: voice, rate: rate) }
  func pausePlayback() { inner.pausePlayback() }
  func resumePlayback() { inner.resumePlayback() }
  func stopPlayback() { inner.stopPlayback() }
  func setRate(_ rate: Double) { inner.setRate(rate) }
}

@MainActor @Suite(.serialized) struct VoiceModeStoreTests {
  private func store(_ audio: VoiceModeFixtureAudio, settings: VoicePreferences? = voice(), server: TranscriptionServer = TranscriptionServer(words: "Book the dentist for Tuesday."),
                     folder: URL = FileManager.default.temporaryDirectory.appending(path: "voice-\(UUID().uuidString)", directoryHint: .isDirectory)) throws -> VoiceModeStore {
    let address = try BotroomAddress.parse("http://127.0.0.1:9", allowLoopbackHTTP: true)
    let store = VoiceModeStore(address: address, cookie: "c", http: server, isCurrent: { true }, onSignedOut: {}, settings: { settings }, folder: folder, makeAudio: { audio })
    store.context = { "ctx" }
    return store
  }

  private func wait(_ what: String, seconds: Double = 20, _ done: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(seconds)
    while !done() {
      guard ContinuousClock.now < deadline else { Issue.record("Timed out waiting for \(what)"); return }
      try await Task.sleep(for: .milliseconds(20))
    }
  }

  @Test(arguments: [(VoiceAudioEnd.failed, "The microphone stopped working. Try again."),
                    (.noMicrophone, "No microphone found. Connect one and try again."),
                    (.notStarted, "The microphone didn’t start. Try again."),
                    (.interrupted, "Voice mode stopped because a call or another app took the microphone.")])
  func aMicrophoneThatEndsSaysWhy(_ end: VoiceAudioEnd, _ words: String) async throws {
    let audio = EndingAudio()
    let address = try BotroomAddress.parse("http://127.0.0.1:9", allowLoopbackHTTP: true)
    let store = VoiceModeStore(address: address, cookie: "c", http: TranscriptionServer(words: ""), isCurrent: { true }, onSignedOut: {},
                               settings: { voice() }, makeAudio: { audio })
    let chat = Conversation()
    store.attach(chat.target())
    store.toggle("bot:pa")
    try await wait("the microphone") { store.state.phase == .listening }
    audio.end(end)
    try await wait("the end") { store.state.phase == .idle }
    #expect(store.notice(for: "bot:pa")?.message == words)
  }

  @Test func startingVoiceModeFirstStopsEveryOtherReadAloudThatAskedToBeStopped() async throws {
    let audio = VoiceModeFixtureAudio([.silence(30)])
    let store = try store(audio)
    let chat = Conversation()
    store.attach(chat.target())
    final class Owner {}
    var listening: Owner? = Owner()
    let gone = Owner()
    var stopped: [String] = []
    store.onStart(try #require(listening)) { stopped.append("listen") }
    store.onStart(gone) { stopped.append("gone") }
    store.onStart(gone) { stopped.append("replaced") }
    listening = nil
    store.toggle("bot:pa")
    #expect(stopped == ["replaced"], "a released owner is dropped and each owner has one action")
    #expect(store.isOn("bot:pa") && store.state.phase == .idle, "the action runs before the microphone opens")
    store.stop()
  }

  @Test func aRecordedSentenceIsHeardSentReadAloudAndItListensAgain() async throws {
    let audio = VoiceModeFixtureAudio([.silence(0.6), .file(VoiceClip.speech)], speed: 2)
    let server = TranscriptionServer(words: "Book the dentist for Tuesday.")
    let folder = FileManager.default.temporaryDirectory.appending(path: "voice-\(UUID().uuidString)", directoryHint: .isDirectory)
    let store = try store(audio, server: server, folder: folder)
    let chat = Conversation()
    chat.speech.store = store
    store.attach(chat.target())
    var seen: [String] = []
    store.toggle("bot:pa")
    #expect(store.isOn("bot:pa"))
    try await wait("the detector") {
      if store.state.phase == .listening && store.state.mic != .live && !seen.contains("waiting") { seen.append("waiting") }
      return store.state.mic == .live
    }
    #expect(seen == ["waiting"], "it waits for the microphone before it says Listening")
    #expect(store.detecting == .speech)
    try await wait("the sentence") { store.state.heard }
    try await wait("the send") { !chat.sent.isEmpty }
    #expect(chat.sent == ["Book the dentist for Tuesday."])
    let request = try #require(await server.requests.first)
    #expect(request.url?.path == "/api/v1/voice/transcribe" && request.url?.query == "chat=chat-1")
    #expect(request.value(forHTTPHeaderField: "Content-Type") == "audio/mp4" && request.value(forHTTPHeaderField: "X-Botroom-Context") == "ctx")
    #expect((request.httpBody?.count ?? 0) >= 1000)
    try await wait("thinking") { store.state.phase == .thinking }
    chat.replies.append(VoiceReply(key: "new", text: "It is booked. **Tuesday** at nine."))
    store.changed()
    try await wait("speaking") { store.state.phase == .speaking }
    #expect(chat.speech.said == ["It is booked. Tuesday at nine."])
    try await wait("the next turn") { store.state.turns == 1 && store.state.phase == .listening }
    #expect(audio.spoken == ["It is booked. Tuesday at nine."])
    store.stop()
    #expect(store.state.phase == .idle && !store.isOn("bot:pa") && store.notice(for: "bot:pa") == nil)
    try await wait("the recording to be deleted") { ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).isEmpty }
  }

  @Test func itDoesNotStartWithoutSpeechToTextOrOverTheLimit() async throws {
    let missing = try store(VoiceModeFixtureAudio([]), settings: voice(sttReady: false))
    missing.attach(Conversation().target())
    missing.toggle("bot:pa")
    try await wait("the notice") { missing.notice(for: "bot:pa") != nil }
    #expect(missing.notice(for: "bot:pa") == DictationNotice(message: "Voice mode needs Groq Whisper (whisper-large-v3-turbo) set up. Add a key. Open Settings → Tools → Voice.", action: .voiceSettings))
    #expect(!missing.isOn("bot:pa"))
    let spent = try store(VoiceModeFixtureAudio([]), settings: voice(cap: "reached"))
    spent.attach(Conversation().target())
    spent.toggle("bot:pa")
    try await wait("the notice") { spent.notice(for: "bot:pa") != nil }
    #expect(spent.notice(for: "bot:pa")?.message == "Your monthly speech limit is reached, so Botroom can’t transcribe. Raise it in Settings → Usage & limits.")
    #expect(spent.notice(for: "bot:pa")?.action == .usage)
  }

  @Test func itAsksForTheMicrophoneOnceAndARefusalOpensSettings() async throws {
    let store = try store(VoiceModeFixtureAudio([], permission: .undetermined, allows: false))
    store.attach(Conversation().target())
    store.toggle("bot:pa")
    try await wait("the question") { store.asking }
    #expect(store.state.phase == .idle)
    store.proceed()
    try await wait("the refusal") { store.notice(for: "bot:pa") != nil }
    #expect(store.notice(for: "bot:pa") == DictationNotice(message: "The microphone is off for Botroom.", action: .systemSettings))
    let denied = try self.store(VoiceModeFixtureAudio([], permission: .denied))
    denied.attach(Conversation().target())
    denied.toggle("bot:pa")
    try await wait("the notice") { denied.notice(for: "bot:pa") != nil }
    #expect(!denied.asking && denied.notice(for: "bot:pa")?.action == .systemSettings)
  }

  @Test func typingPausesItAndLeavingEndsIt() async throws {
    let audio = VoiceModeFixtureAudio([.silence(30)], speed: 4)
    let store = try store(audio)
    let chat = Conversation()
    store.attach(chat.target())
    store.toggle("bot:pa")
    try await wait("listening") { store.state.phase == .listening }
    chat.draft = "Actually"
    store.changed()
    #expect(store.state.phase == .paused && store.state.paused == .typing && store.state.mic == .closed)
    chat.draft = ""
    store.changed()
    #expect(store.state.phase == .listening)
    store.detach("bot:pa")
    #expect(store.state.phase == .idle && !store.active)
    store.toggle("bot:pa")
    #expect(!store.active, "a conversation that left the screen cannot start it")
  }

  @Test func liveReadAlongStreamsInterimFinalAndBargeInTurns() throws {
    let store = try store(VoiceModeFixtureAudio([]))
    store.recordCallTranscript(speaker: .user, text: "What can we", final: false)
    #expect(store.callTranscript.count == 1)
    #expect(store.callTranscript[0].speaker == .user)
    #expect(store.callTranscript[0].text == "What can we")
    #expect(!store.callTranscript[0].isFinal)

    store.recordCallTranscript(speaker: .user, text: "What can we make with cardboard?", final: true)
    #expect(store.callTranscript.count == 1)
    #expect(store.callTranscript[0].text == "What can we make with cardboard?")
    #expect(store.callTranscript[0].isFinal)

    store.recordCallTranscript(speaker: .bot, text: "A tiny movie theater!", final: false)
    #expect(store.callTranscript.count == 2)
    #expect(store.callTranscript[1].speaker == .bot)
    #expect(!store.callTranscript[1].isFinal)

    store.recordCallTranscript(speaker: .user, text: "Wait, what about tickets?", final: true)
    #expect(store.callTranscript.count == 3)
    #expect(store.callTranscript[1].isFinal, "barge-in finalizes the previous bot line")
    #expect(store.callTranscript[2].speaker == .user)
    #expect(store.callTranscript[2].text == "Wait, what about tickets?")

    store.stop()
    #expect(store.callTranscript.isEmpty)
  }

  @Test func startCallOpensRealtimeWithoutTargetAfterBackgroundSuspensionAndClearsHiddenMute() async throws {
    let audio = RealtimeTestAudio()
    let address = try BotroomAddress.parse("http://127.0.0.1:9", allowLoopbackHTTP: true)
    let store = VoiceModeStore(address: address, cookie: "c", http: TranscriptionServer(words: ""), isCurrent: { true }, onSignedOut: {},
                               settings: { voice(callEngine: "call-classic") }, makeAudio: { audio })
    var created: FakeRealtimeTransport?
    store.makeRealtime = { chatId, handlers in
      let transport = FakeRealtimeTransport(chatId: chatId, handlers: handlers)
      created = transport
      return transport
    }
    var endedKeys: [String] = []
    store.onRealtimeEnded = { endedKeys.append($0) }

    store.setHidden(true)
    store.end()

    store.startCall(botId: "pa", chatId: "chat-checkin", muted: false)
    try await wait("realtime ready") { store.activeEngine == "fish-realtime" && store.state.phase == .listening }

    let transport = try #require(created)
    #expect(transport.chatId == "chat-checkin")
    #expect(transport.started)
    #expect(transport.muteChanges == [false])
    #expect(audio.listening)

    let chat = Conversation()
    store.attach(chat.target())
    #expect(store.active && !transport.closed)

    store.detach("bot:other")
    #expect(store.active && !transport.closed)

    transport.handlers.onClosed(nil)
    try await wait("realtime ended callback") { endedKeys == ["bot:pa"] }
    #expect(!store.active)
  }
}
