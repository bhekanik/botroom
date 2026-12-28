import Foundation
import Testing
@testable import BotroomCore

@MainActor private final class FakeSample: VoiceSampling {
  var spoken: [String] = []
  var played: [Data] = []
  var stops = 0
  var canPlay = true
  func speak(_ words: String, rate: Double) -> Bool { spoken.append(words); return canPlay }
  func play(_ audio: Data, rate: Double) -> Bool { played.append(audio); return true }
  func stop() { stops += 1 }
}

@MainActor private final class FakeRecorder: DictationRecording {
  var permission: MicrophonePermission = .granted
  var failure: DictationRecorderFailure?
  var onEnd: (@MainActor (DictationRecorderEnd) -> Void)?
  var maxSeconds = 0.0
  var cancels = 0
  func start(maxSeconds: Double, onLevel: @escaping @MainActor (Double) -> Void, onEnd: @escaping @MainActor (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure) {
    self.maxSeconds = maxSeconds
    self.onEnd = onEnd
    if let failure { throw failure }
  }
  func stop() async throws(DictationRecorderFailure) -> DictationClip { DictationClip(data: Data([7, 7]), milliseconds: 900) }
  func cancel() { cancels += 1 }
}

private actor SpeechServer: HTTPClient {
  private var replies: [HTTPResult?]
  private(set) var requests: [URLRequest] = []
  init(_ replies: [HTTPResult?]) { self.replies = replies }
  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    requests.append(request)
    guard !replies.isEmpty, let reply = replies.removeFirst() else { throw .unreachable }
    return reply
  }
}

@MainActor @Suite struct VoiceSetupTests {
  private let fixtures = ServiceFixtures.self
  private let address = try! BotroomAddress.parse("room.example.com")

  private func store(_ pages: [HTTPResult], _ posts: [SettingsServer.Post] = []) async -> (VoicePreferencesStore, SettingsServer) {
    let server = SettingsServer(page: "/api/v1/voice", pages: pages, posts: posts)
    let store = VoicePreferencesStore(address: address, cookie: "fixture", http: server, isCurrent: { true }, onSignedOut: {})
    await store.refresh()
    return (store, server)
  }

  private func settle(_ test: VoiceProviderTest) async {
    for _ in 0..<200 where test.phase == .working { try? await Task.sleep(for: .milliseconds(10)) }
  }

  @Test func aProvidersSetUpComesFromTheServer() async throws {
    let (store, _) = await store([fixtures.voice(config: #"{"baseUrl":"https://speech.example.com"}"#)])
    let value = try #require(store.value)
    #expect(value.providers.map(\.id) == ["browser", "deepgram", "kokoro", "groq"])
    let kokoro = try #require(value.provider("kokoro"))
    #expect(kokoro.hasServer && value.isSetUp(kokoro) && kokoro.fields.first?.initial == "https://speech.example.com")
    #expect(value.provider("deepgram")?.fields.first?.initial == "thalia")
    #expect(value.rowStatus(try #require(value.provider("groq"))) == "Default" && value.rowStatus(kokoro) == "Not set up")
    #expect(value.tool == ToolStatus(value: "Ready", help: "Read aloud: This device. Dictation: Groq."))
  }

  @Test func aLostKeyIsReadBackAndStaysNowhere() async throws {
    let (store, server) = await store([fixtures.voice(), fixtures.voice(keys: fixtures.savedKey("groq", "71x9"))], [.lost])
    #expect(await store.saveKey("groq", SecretText(ServiceFixtures.key)))
    #expect(store.value?.key("groq").line("Groq API key") == "Groq API key ending 71x9. Only your requests use it.")
    #expect(await server.sent.count == 1)
    #expect(try await server.body(0) == #"{"key":"\#(ServiceFixtures.key)","provider":"groq"}"#)
    #expect(!fixtures.words(store).contains("FIXTURE"))
  }

  @Test func aServersAddressAndTokenAreReadBack() async throws {
    let saved = fixtures.voice(keys: fixtures.savedKey("kokoro", "71x9"), config: #"{"baseUrl":"https://speech.example.com"}"#)
    let (store, server) = await store([fixtures.voice(), saved, fixtures.voice()], [.lost, .lost])
    let kokoro = try #require(store.value?.provider("kokoro"))
    #expect(await store.saveProvider(kokoro, config: ["baseUrl": "https://speech.example.com/"], token: SecretText(ServiceFixtures.key)))
    #expect(try await server.body(0) == #"{"config":{"baseUrl":"https://speech.example.com/"},"provider":"kokoro","token":"\#(ServiceFixtures.key)"}"#)
    #expect(await store.removeProvider(kokoro))
    #expect(await server.sent.count == 2)
  }

  @Test func aRefusedAddressKeepsTheServersWords() async throws {
    let (store, _) = await store([fixtures.voice()], [.reply(SettingsServer.refusal("Enter your server’s address first."))])
    let kokoro = try #require(store.value?.provider("kokoro"))
    #expect(await !store.saveProvider(kokoro, config: ["baseUrl": "x"], token: nil))
    #expect(store.page.error(for: VoicePreferencesStore.Key.provider) == "Enter your server’s address first.")
  }

  @Test func theDefaultAndTheFallbackAreSentForTheirKind() async throws {
    let (store, server) = await store([fixtures.voice()], [.reply(fixtures.voice(tts: "deepgram")), .reply(fixtures.voice(tts: "deepgram", fallback: "browser")), .reply(fixtures.voice(tts: "deepgram"))])
    let deepgram = try #require(store.value?.provider("deepgram")), browser = try #require(store.value?.provider("browser")), kokoro = try #require(store.value?.provider("kokoro"))
    await store.makeDefault(kokoro)
    #expect(await server.sent.isEmpty)
    await store.makeDefault(deepgram)
    await store.useAsFallback(browser, true)
    #expect(store.value?.isFallback(browser) == true)
    await store.useAsFallback(browser, false)
    #expect(try await [server.body(0), server.body(1), server.body(2)] == [#"{"ttsEngine":"deepgram"}"#, #"{"ttsFallback":"browser"}"#, #"{"ttsFallback":null}"#])
  }

  @Test func aCancelledPreviewStaysSilentAndAFailedOneDoesNotClaimToBePlaying() async throws {
    let sample = FakeSample()
    let test = VoiceProviderTest(account: fixtures.account(SpeechServer([])), context: { "ctx" }, sample: sample)
    test.preview(engine: "browser", rate: 1)
    test.cancel()
    sample.canPlay = false
    test.preview(engine: "browser", rate: 1)
    await settle(test)
    #expect(sample.spoken == [VoiceProviderTest.phrase])
    #expect(test.result == .init(ok: false, message: "Could not play this audio. Try again."))
  }

  @Test func aReadAloudTestAsksThatProviderAndPlaysItsAudio() async throws {
    let (store, _) = await store([fixtures.voice()])
    let deepgram = try #require(store.value?.provider("deepgram")), browser = try #require(store.value?.provider("browser"))
    let audio = HTTPResult(status: 200, headers: ["Content-Type": "audio/mpeg"], body: Data([1, 2, 3]))
    let server = SpeechServer([audio, SettingsServer.refusal("Limit reached."), nil])
    let sample = FakeSample()
    let test = VoiceProviderTest(account: fixtures.account(server), context: { "ctx" }, sample: sample)
    test.speak(deepgram)
    await settle(test)
    #expect(test.result == .init(ok: true, message: "Deepgram answered. Playing it now.") && sample.played == [Data([1, 2, 3])])
    test.speak(deepgram)
    await settle(test)
    #expect(test.result == .init(ok: false, message: "Limit reached."))
    test.speak(deepgram)
    await settle(test)
    #expect(test.result?.ok == false)
    test.speak(browser)
    await settle(test)
    #expect(sample.spoken == [VoiceProviderTest.phrase])
    let first = try #require(await server.requests.first)
    let body = try #require(try JSONSerialization.jsonObject(with: first.httpBody ?? Data()) as? [String: String])
    #expect(first.url?.path == "/api/v1/voice/speak" && first.value(forHTTPHeaderField: "X-Botroom-Context") == "ctx" && first.url?.query() == nil)
    #expect(body == ["text": VoiceProviderTest.phrase, "provider": "deepgram"])
    #expect(await server.requests.count == 3)
  }

  @Test func aDictationTestSendsOneClipToThatProvider() async throws {
    let (store, _) = await store([fixtures.voice()])
    let groq = try #require(store.value?.provider("groq"))
    let heard = SettingsServer.ok(#"{"text":" Hello there ","seconds":1,"provider":"groq","cap":"ok"}"#)
    let server = SpeechServer([heard])
    let recorder = FakeRecorder()
    let test = VoiceProviderTest(account: fixtures.account(server), context: { "ctx" }, sample: FakeSample(), makeRecorder: { recorder })
    test.record(groq)
    await settle(test)
    #expect(test.phase == .recording && recorder.maxSeconds == 8)
    recorder.onEnd?(.limit)
    await settle(test)
    #expect(test.result == .init(ok: true, message: "Heard: “Hello there”"))
    let request = try #require(await server.requests.first)
    #expect(request.url?.query() == "provider=groq" && request.httpBody == Data([7, 7]))
    #expect(await server.requests.count == 1)
  }

  @Test func leavingEndsTheTestAndDropsItsRecording() async throws {
    let (store, _) = await store([fixtures.voice()])
    let groq = try #require(store.value?.provider("groq"))
    let server = SpeechServer([])
    let recorder = FakeRecorder(), sample = FakeSample()
    let test = VoiceProviderTest(account: fixtures.account(server), context: { "ctx" }, sample: sample, makeRecorder: { recorder })
    test.record(groq)
    await settle(test)
    test.cancel()
    #expect(test.phase == .idle && recorder.cancels == 1 && sample.stops == 1)
    test.stopRecording(groq)
    #expect(await server.requests.isEmpty)
    recorder.failure = .denied
    test.record(groq)
    await settle(test)
    #expect(test.result == .init(ok: false, message: DictationCopy.denied))
  }
}
