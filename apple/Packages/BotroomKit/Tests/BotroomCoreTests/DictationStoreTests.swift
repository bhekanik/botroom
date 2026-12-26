import BotroomContract
import Foundation
import Testing
@testable import BotroomCore

@MainActor private final class FakeRecorder: DictationRecording {
  var permission: MicrophonePermission = .granted
  var startFailure: DictationRecorderFailure?
  var stopFailure: DictationRecorderFailure?
  var clip = DictationClip(data: Data(repeating: 7, count: 2000), milliseconds: 1500)
  var starts = 0, stops = 0, cancels = 0
  var maxSeconds = 0.0
  var onEnd: (@MainActor (DictationRecorderEnd) -> Void)?
  var onLevel: (@MainActor (Double) -> Void)?

  func start(maxSeconds: Double, onLevel: @escaping @MainActor (Double) -> Void,
             onEnd: @escaping @MainActor (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure) {
    starts += 1
    self.maxSeconds = maxSeconds
    self.onLevel = onLevel
    self.onEnd = onEnd
    if let startFailure { throw startFailure }
  }

  func stop() async throws(DictationRecorderFailure) -> DictationClip {
    stops += 1
    if let stopFailure { throw stopFailure }
    return clip
  }

  func cancel() { cancels += 1 }
}

private actor SpeechServer: HTTPClient {
  enum Answer: Sendable { case reply(HTTPResult), lost(TransportFailure) }
  private var answers: [Answer]
  private var gates: [CheckedContinuation<Void, Never>] = []
  private let holds: Bool
  private(set) var requests: [URLRequest] = []

  init(_ answers: [Answer], holds: Bool = false) { self.answers = answers; self.holds = holds }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    if holds { await withCheckedContinuation { gates.append($0) } }
    guard !answers.isEmpty else { throw .unreachable }
    switch answers.removeFirst() {
    case .reply(let result): return result
    case .lost(let failure): throw failure
    }
  }

  func release() { for gate in gates { gate.resume() }; gates = [] }

  static func words(_ text: String) -> Answer {
    .reply(HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"text":"\#(text)","seconds":1.5,"provider":"groq","cap":"ok"},\#(ScriptedCommands.meta)}"#.utf8)))
  }

  static func refusal(_ status: Int, _ code: String, reason: String? = nil, _ message: String = "No.") -> Answer {
    let reason = reason.map { #","reason":"\#($0)""# } ?? ""
    return .reply(HTTPResult(status: status, headers: [:], body: Data(
      #"{"error":{"code":"\#(code)","message":"\#(message)","retryable":false,"requestId":"2b6a8c8c-3725-4a97-a915-b93a070f21bf"\#(reason)}}"#.utf8)))
  }
}

@MainActor @Suite struct DictationStoreTests {
  private final class Drafts {
    var text: [String: String] = [:]
    var context: String? = "account-context"
    var current = true
    var signedOut = 0
  }

  private let recorder = FakeRecorder()
  private let drafts = Drafts()

  private func store(_ server: SpeechServer, settings: VoicePreferences? = DictationFixtures.ready) -> DictationStore {
    DictationStore(address: try! BotroomAddress.parse("room.example.com"), cookie: "fixture", http: server,
                   isCurrent: { [drafts] in drafts.current }, onSignedOut: { [drafts] in drafts.signedOut += 1 },
                   settings: { settings }, makeRecorder: { [recorder] in recorder })
  }

  private func draft(_ bot: String = "pa", chat: String? = "chat/one") -> DictationDraft {
    DictationDraft(botId: bot, chatId: { chat }, context: { [drafts] in drafts.context }, insert: { [drafts] words in
      drafts.text[bot] = DictationDraft.appended(words, to: drafts.text[bot] ?? "")
    })
  }

  private func settle(_ store: DictationStore, _ phase: DictationMachine.Phase, sourceLocation: SourceLocation = #_sourceLocation) async {
    let deadline = ContinuousClock.now + .seconds(10)
    while store.phase != phase, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(2)) }
    #expect(store.phase == phase, sourceLocation: sourceLocation)
  }

  private func record(_ store: DictationStore, _ bot: String = "pa") async {
    store.toggle(draft(bot))
    await settle(store, .recording)
  }

  private func dictate(_ store: DictationStore) async {
    await record(store)
    store.toggle(draft())
    await settle(store, .idle)
  }

  @Test func dictationUploadsTheRecordingOnceAndWritesAfterTheDraft() async throws {
    let server = SpeechServer([SpeechServer.words("  book the table ")])
    let store = store(server)
    drafts.text["pa"] = "Please"
    await record(store)
    #expect(store.destination == "Groq Whisper" && store.recordingSince != nil && recorder.maxSeconds == 90)
    recorder.onLevel?(0.7)
    #expect(store.meter.level == 0.7)
    #expect(store.blocksSend("pa") && !store.blocksSend("other"))
    store.toggle(draft())
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "Please book the table" && store.insertions == 1 && store.meter.level == 0)
    #expect(store.notice(for: "pa") == nil && !store.blocksSend("pa"))
    let requests = await server.requests
    #expect(requests.count == 1)
    let request = try #require(requests.first)
    #expect(request.url?.absoluteString == "https://room.example.com/api/v1/voice/transcribe?chat=chat%2Fone")
    #expect(request.httpMethod == "POST" && request.value(forHTTPHeaderField: "Content-Type") == "audio/mp4")
    #expect(request.value(forHTTPHeaderField: "X-Botroom-Context") == "account-context")
    #expect(request.value(forHTTPHeaderField: "Origin") == "https://room.example.com")
    #expect(request.httpBody == recorder.clip.data && request.timeoutInterval >= 120)
  }

  @Test func aLostReplyKeepsTheRecordingAndOnlyRetrySendsItAgain() async throws {
    let server = SpeechServer([.lost(.unreachable), .lost(.offline), SpeechServer.words("hello")])
    let store = store(server)
    await dictate(store)
    #expect(store.notice(for: "pa")?.message == "Can’t reach Botroom. Your recording is kept.")
    #expect(store.keepsRecording(for: "pa") && drafts.text["pa"] == nil)
    try await Task.sleep(for: .milliseconds(100))
    #expect(await server.requests.count == 1)
    store.toggle(draft())
    #expect(store.phase == .idle && recorder.starts == 1, "A kept recording is never replaced by a new one.")
    store.retry(draft())
    await settle(store, .idle)
    #expect(store.keepsRecording(for: "pa"))
    #expect(await server.requests.count == 2)
    store.retry(draft())
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "hello" && !store.keepsRecording(for: "pa") && store.notice(for: "pa") == nil)
    let bodies = await server.requests.map(\.httpBody)
    #expect(Set(bodies).count == 1 && bodies.count == 3 && recorder.starts == 1)
  }

  @Test func anUnreadableReplyIsLostToo() async {
    for (answer, message) in [(SpeechServer.Answer.reply(HTTPResult(status: 502, headers: [:], body: Data("<html>".utf8))), "Something went wrong on the Botroom server. Your recording is kept."),
                              (.reply(HTTPResult(status: 200, headers: [:], body: Data("<html>".utf8))), "Botroom’s answer couldn’t be read. Your recording is kept.")] {
      let store = store(SpeechServer([answer]))
      await dictate(store)
      #expect(store.notice(for: "pa")?.message == message && store.keepsRecording(for: "pa"))
    }
  }

  @Test func aRefusalSaysTheServersWordsAndOffersItsFix() async {
    let cases: [(SpeechServer.Answer, DictationNotice.Action?, Bool)] = [
      (SpeechServer.refusal(403, "operation_denied", reason: "cap_reached"), .usage, true),
      (SpeechServer.refusal(409, "idempotency_conflict", reason: "missing_key"), .voiceSettings, true),
      (SpeechServer.refusal(503, "unavailable", reason: "bad_key"), .voiceSettings, true),
      (SpeechServer.refusal(503, "unavailable", reason: "busy"), nil, true),
      (SpeechServer.refusal(400, "invalid_input", reason: "timeout"), nil, true),
      (SpeechServer.refusal(409, "idempotency_conflict"), nil, true),
      (SpeechServer.refusal(400, "invalid_input", reason: "too_short"), nil, false),
      (SpeechServer.refusal(413, "invalid_input", reason: "too_large"), nil, false),
    ]
    for (answer, action, kept) in cases {
      let store = store(SpeechServer([answer]))
      await dictate(store)
      #expect(store.notice(for: "pa") == DictationNotice(message: kept ? "No. Your recording is kept." : "No.", action: action))
      #expect(store.keepsRecording(for: "pa") == kept)
    }
  }

  @Test func silenceAndAShortRecordingLeaveTheDraft() async {
    drafts.text["pa"] = "Kept"
    let silent = store(SpeechServer([SpeechServer.words("  ")]))
    await dictate(silent)
    #expect(silent.notice(for: "pa")?.message == "Didn’t catch anything. Try again closer to the microphone.")
    recorder.clip = DictationClip(data: Data(count: 10), milliseconds: 599)
    let server = SpeechServer([])
    let short = store(server)
    await dictate(short)
    #expect(short.notice(for: "pa")?.message == "That was too short to hear. Tap the mic, speak, then tap again.")
    #expect(await server.requests.isEmpty && drafts.text["pa"] == "Kept")
  }

  @Test func aMicrophoneThatCannotRecordSaysWhy() async {
    let cases: [(DictationRecorderFailure, String, DictationNotice.Action?)] = [
      (.denied, "The microphone is off for Botroom.", .systemSettings),
      (.noMicrophone, "No microphone found. Connect one and try again.", nil),
      (.failed, "The microphone stopped working. Try again.", nil),
    ]
    for (failure, message, action) in cases {
      recorder.startFailure = failure
      let store = store(SpeechServer([]))
      store.toggle(draft())
      await settle(store, .idle)
      #expect(store.notice(for: "pa") == DictationNotice(message: message, action: action))
      store.dismiss("pa")
      #expect(store.notice(for: "pa") == nil)
    }
    recorder.startFailure = nil
    let store = store(SpeechServer([]))
    await record(store)
    recorder.onEnd?(.failed)
    await settle(store, .idle)
    #expect(store.notice(for: "pa")?.message == "The microphone stopped working. Try again." && recorder.cancels == 1)
    recorder.stopFailure = .failed
    await dictate(store)
    #expect(store.notice(for: "pa")?.message == "The microphone stopped working. Try again." && !store.keepsRecording(for: "pa"))
  }

  @Test func theFirstUseSaysWhereTheRecordingGoesBeforeTheSystemAsks() async {
    recorder.permission = .undetermined
    let store = store(SpeechServer([]))
    store.toggle(draft())
    await settle(store, .asking)
    #expect(recorder.starts == 0 && store.destination == "Groq Whisper")
    store.cancel()
    #expect(store.phase == .idle && recorder.starts == 0)
    store.toggle(draft())
    await settle(store, .asking)
    store.proceed()
    await settle(store, .recording)
    #expect(recorder.starts == 1)
  }

  @Test func aProviderThatIsNotSetUpStopsBeforeTheMicrophone() async {
    let store = store(SpeechServer([]), settings: DictationFixtures.notSetUp)
    store.toggle(draft())
    await settle(store, .idle)
    #expect(store.notice(for: "pa") == DictationNotice(
      message: "Dictation needs Groq Whisper set up. Add a Groq key. Open Settings → Tools → Voice.", action: .voiceSettings))
    #expect(recorder.starts == 0)
  }

  @Test func unreadSettingsStillRecordWithTheUsualLimit() async {
    let store = store(SpeechServer([]), settings: nil)
    await record(store)
    #expect(recorder.maxSeconds == 120 && store.destination == nil)
  }

  @Test func theLimitTranscribesWhatWasSaid() async {
    let server = SpeechServer([SpeechServer.words("all of it")])
    let store = store(server)
    await record(store)
    recorder.onEnd?(.limit)
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "all of it")
  }

  @Test func leavingTheScreenKeepsTheRecordingAndSendsNothing() async {
    let server = SpeechServer([SpeechServer.words("later")])
    let store = store(server)
    await record(store)
    store.interrupt()
    await settle(store, .idle)
    #expect(store.notice(for: "pa")?.message == "Recording stopped. Your recording is kept.")
    #expect(await server.requests.isEmpty)
    store.retry(draft())
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "later")
    #expect(await server.requests.count == 1)
  }

  @Test func aPausedRoomKeepsTheRecordingAndASignedOutOneForgetsIt() async {
    let server = SpeechServer([SpeechServer.words("after the pause")])
    let voice = VoicePreferencesStore(address: try! BotroomAddress.parse("room.example.com"), cookie: "fixture", http: server,
                                      isCurrent: { [drafts] in drafts.current }, onSignedOut: {})
    let store = voice.dictation
    store.useRecorder(recorder)
    await record(store)
    voice.suspend()
    await settle(store, .idle)
    #expect(recorder.stops == 1 && store.keepsRecording(for: "pa"))
    voice.activate()
    #expect(store.notice(for: "pa")?.message == "Recording stopped. Your recording is kept.")
    drafts.current = false
    voice.suspend()
    #expect(!store.keepsRecording(for: "pa") && store.notice(for: "pa") == nil && drafts.text.isEmpty)
  }

  @Test func wordsThatArriveWhileTheRoomIsPausedStillLand() async {
    let server = SpeechServer([SpeechServer.words("in time")], holds: true)
    let store = store(server)
    await record(store)
    store.toggle(draft())
    while await server.requests.isEmpty { await Task.yield() }
    store.suspend()
    await server.release()
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "in time")
  }

  @Test func cancelDropsALateAnswerButNotARecordingKeptEarlier() async {
    let server = SpeechServer([SpeechServer.words("too late"), .lost(.offline)], holds: true)
    let store = store(server)
    await record(store)
    store.toggle(draft())
    while await server.requests.isEmpty { await Task.yield() }
    store.cancel()
    await server.release()
    try? await Task.sleep(for: .milliseconds(50))
    #expect(drafts.text.isEmpty && store.phase == .idle && !store.keepsRecording(for: "pa") && store.notice(for: "pa") == nil)

    await record(store)
    store.toggle(draft())
    while await server.requests.count < 2 { await Task.yield() }
    await server.release()
    await settle(store, .idle)
    #expect(store.keepsRecording(for: "pa"))
    store.retry(draft())
    while await server.requests.count < 3 { await Task.yield() }
    store.cancel()
    await server.release()
    #expect(store.keepsRecording(for: "pa") && store.notice(for: "pa")?.message == "Your recording is kept.")
    store.dismiss("pa")
    #expect(!store.keepsRecording(for: "pa") && store.canStart("pa"))
  }

  @Test func wordsLandInTheBotTheRecordingBeganIn() async {
    let store = store(SpeechServer([SpeechServer.words("for the first")]))
    await record(store, "first")
    store.toggle(draft("second"))
    await settle(store, .idle)
    #expect(drafts.text == ["first": "for the first"])
  }

  @Test func leavingTheConversationEndsDictationOnlyForTheVisitThatLeft() async {
    let store = store(SpeechServer([]))
    let first = UUID(), second = UUID()
    store.enter(first)
    await record(store)
    store.enter(second)
    store.leave(first)
    #expect(store.phase == .recording)
    store.leave(second)
    #expect(store.phase == .idle && recorder.cancels == 1 && recorder.stops == 0)
  }

  @Test func aHandOffInterruptsDictationAndRestoresThePreviousVisit() async {
    let store = store(SpeechServer([]))
    let conversation = UUID(), thread = UUID()
    store.enter(conversation)
    await record(store)
    store.enter(thread, interruptRecording: true)
    #expect(store.phase == .idle)
    store.leave(thread)
    await record(store)
    store.leave(conversation)
    #expect(store.phase == .idle && recorder.cancels == 2)
  }

  @Test func signingOutClosesTheMicrophoneAndForgetsEverything() async {
    let server = SpeechServer([.lost(.offline), SpeechServer.words("another account")], holds: true)
    let store = store(server)
    await record(store)
    store.toggle(draft())
    while await server.requests.isEmpty { await Task.yield() }
    await server.release()
    await settle(store, .idle)
    #expect(store.keepsRecording(for: "pa"))
    await record(store, "second")
    store.toggle(draft("second"))
    while await server.requests.count < 2 { await Task.yield() }
    drafts.current = false
    store.end()
    await server.release()
    try? await Task.sleep(for: .milliseconds(50))
    #expect(drafts.text.isEmpty && store.phase == .idle && !store.keepsRecording(for: "pa") && store.notice(for: "pa") == nil && store.destination == nil)
    store.toggle(draft())
    #expect(store.phase == .idle && recorder.starts == 2)
  }

  @Test func signingOutWhileRecordingClosesTheMicrophone() async {
    let store = store(SpeechServer([]))
    await record(store)
    store.end()
    #expect(recorder.cancels == 1 && store.phase == .idle && !store.canStart("pa"))
    store.resume()
    #expect(store.canStart("pa"))
  }

  @Test func anEndedSessionStopsAndSignsOutOnce() async {
    let store = store(SpeechServer([SpeechServer.refusal(401, "auth_required")]))
    await record(store)
    store.toggle(draft())
    await settle(store, .idle)
    #expect(drafts.signedOut == 1 && drafts.text.isEmpty && !store.keepsRecording(for: "pa"))
  }

  @Test func aRecordingBeforeTheAccountIsReadyIsKept() async {
    drafts.context = nil
    let server = SpeechServer([SpeechServer.words("ready")])
    let store = store(server)
    await dictate(store)
    #expect(store.notice(for: "pa")?.message == "Not ready yet. Try again in a moment. Your recording is kept.")
    #expect(await server.requests.isEmpty)
    drafts.context = "account-context"
    store.retry(draft())
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "ready")
  }

  @Test func aQuickTapRecordsHandsFreeAndAHoldEndsOnRelease() async throws {
    let store = store(SpeechServer([SpeechServer.words("held"), SpeechServer.words("tapped")]))
    store.press(draft())
    store.release()
    await settle(store, .recording)
    store.press(draft())
    store.release()
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "held")
    store.press(draft())
    await settle(store, .recording)
    try await Task.sleep(for: .milliseconds(350))
    store.release()
    await settle(store, .idle)
    #expect(drafts.text["pa"] == "held tapped" && recorder.stops == 2)
  }
}

enum DictationFixtures {
  static let ready = VoicePreferences(decode(ready: true))!
  static let notSetUp = VoicePreferences(decode(ready: false))!

  static func reply(provider: String = "groq", fallback: String? = nil, language: String = "auto", ready: Bool = true) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: json(provider: provider, fallback: fallback, language: language, ready: ready))
  }

  private static func decode(ready: Bool) -> Components.Schemas.Voice {
    try! JSONDecoder().decode(Components.Schemas.VoiceEnvelope.self, from: json(provider: "groq", fallback: nil, language: "auto", ready: ready)).data
  }

  private static func json(provider: String, fallback: String?, language: String, ready: Bool) -> Data {
    func entry(_ id: String, _ kind: String, _ label: String, _ state: String) -> String {
      #"{"id":"\#(id)","kind":"\#(kind)","label":"\#(label)","price":"Free","privacy":{"status":"dpa","note":"Kept 30 days."},"ownerOnly":false,"selfHosted":false,"builtIn":false,"optionalCredential":false,"fields":[],"setup":{"steps":[],"cost":"Free"},"state":"\#(state)","config":{},"isDefault":false,"isFallback":false}"#
    }
    let providers = [entry("browser", "tts", "Browser voice", "ready"), entry("groq", "stt", "Groq Whisper", ready ? "ready" : "not-set-up"),
                     entry("self", "stt", "Self-hosted speech-to-text (Whisper, Parakeet…)", "offline"), entry("nova", "stt", "Deepgram Nova", "not-set-up")]
    let saved = fallback.map { #""\#($0)""# } ?? "null"
    let reason = ready ? "null" : #""Add a Groq key.""#
    return Data(#"{"data":{"storage":true,"premiumAllowed":true,"sttProvider":"\#(provider)","ttsEngine":"browser","callEngine":"call-auto","sttFallback":\#(saved),"ttsFallback":null,"callFallback":"call-cascade","language":"\#(language)","voice":"aura","speed":1,"autoRead":false,"voices":[],"languages":[{"value":"auto","label":"Automatic"},{"value":"zu","label":"isiZulu"}],"providers":[\#(providers.joined(separator: ","))],"keys":{},"ready":{"stt":{"provider":"groq","ok":\#(ready),"state":"ready","reason":\#(reason)},"tts":{"provider":"browser","ok":true,"state":"ready"},"call":{"provider":"call-auto","ok":true,"state":"ready"}},"limits":{"maxRecordingSeconds":90,"maxSpeakChars":1800},"cap":{"spentMicros":0,"state":"ok"}},"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8)
  }
}
