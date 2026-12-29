import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite(.serialized) struct VoiceSettingsTestInVoiceModeTests {
  private final class Sample: VoiceSampling {
    var calls: [String] = []
    func speak(_ words: String, rate: Double) -> Bool { calls.append("speak"); return true }
    func play(_ audio: Data, rate: Double) -> Bool { calls.append("play"); return true }
    func stop() { calls.append("stop") }
  }

  private final class Speech: VoiceModeSpeech {
    func read(id: String, title: String, text: String, chatId: String?, route: any ReadAloudRoute) {}
    func pause() {}
    func resume() {}
    func stop() {}
    var reading: Bool { false }
    var problem: String? { nil }
  }

  private struct Offline: HTTPClient {
    func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult { throw .unreachable }
  }

  private func preferences() throws -> VoicePreferencesStore {
    let store = VoicePreferencesStore(address: try BotroomAddress.parse("http://127.0.0.1:9", allowLoopbackHTTP: true), cookie: "c", http: Offline(),
                                      isCurrent: { true }, onSignedOut: {})
    store.voiceMode.makeAudio = { VoiceModeFixtureAudio([.silence(30)]) }
    store.voiceMode.attach(VoiceModeTarget(key: "bot:pa", title: "PA", chatId: { "chat-1" }, replies: { [] }, live: { nil }, busy: { false },
                                           typing: { false }, send: { _ in true }, speech: Speech()))
    return store
  }

  @Test func theVoiceTestNeitherPlaysNorRecordsWhileVoiceModeRuns() throws {
    let preferences = try preferences()
    let sample = Sample()
    let test = preferences.makeTest(sample: sample)
    #expect(!test.blocked)
    preferences.voiceMode.toggle("bot:pa")
    #expect(test.blocked)
    let mark = sample.calls.count
    test.preview(engine: "browser", rate: 1)
    #expect(sample.calls.count == mark, "nothing plays")
    #expect(test.result == VoiceProviderTest.Result(ok: false, message: VoiceProviderTest.voiceModeOn))
    preferences.voiceMode.stop()
    #expect(!test.blocked)
  }

  @Test func startingVoiceModeStopsAVoiceTestThatPlays() async throws {
    let preferences = try preferences()
    let sample = Sample()
    let test = preferences.makeTest(sample: sample)
    test.preview(engine: "browser", rate: 1)
    for _ in 0..<200 where test.phase == .working { await Task.yield() }
    #expect(sample.calls == ["speak"])
    preferences.voiceMode.toggle("bot:pa")
    #expect(sample.calls == ["speak", "stop"])
    preferences.voiceMode.stop()
  }
}
