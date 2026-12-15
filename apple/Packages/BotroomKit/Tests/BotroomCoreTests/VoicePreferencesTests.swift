import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct VoicePreferencesTests {
  private let address = try! BotroomAddress.parse("room.example.com")

  private func store(_ server: NerdServer, current: @escaping @MainActor () -> Bool = { true },
                     signedOut: @escaping @MainActor () -> Void = {}) -> VoicePreferencesStore {
    VoicePreferencesStore(address: address, cookie: "fixture", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  @Test func anAcceptedSaveWithALostResponseReadsBackWithoutReplaying() async throws {
    let server = NerdServer([reply(speed: 1), ScriptedTranscripts.missing, reply(speed: 1.25)])
    let settings = store(server)
    await settings.refresh()
    await settings.set(.speed(1.25))
    #expect(settings.value?.speed == 1.25 && settings.error == nil && settings.canChange)
    let requests = await server.requests
    #expect(requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
    let request = try #require(requests.first { $0.httpMethod == "POST" })
    #expect(request.url?.path == "/api/v1/voice/settings")
    #expect(request.value(forHTTPHeaderField: "Origin") == address.originHeader)
    #expect(request.value(forHTTPHeaderField: "Cookie") == "__Secure-botroom.session_token=fixture")
    let data = try #require(request.httpBody)
    let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: Double])
    #expect(body == ["speed": 1.25])
  }

  @Test func aLateUnauthorizedReplyCannotEndAnotherSignIn() async {
    let unauthorized = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in again."}}"#.utf8))
    let server = NerdServer([unauthorized], holdAt: 1)
    var current = true
    var ended = false
    let settings = store(server, current: { current }, signedOut: { ended = true })
    let read = Task { await settings.refresh() }
    await server.waitForHold()
    settings.suspend()
    current = false
    await server.release()
    await read.value
    #expect(!ended && settings.value == nil && !settings.canChange)
  }

  @Test func dictationChoicesAreTheReadyProvidersAndClearingTheFallbackSendsNull() async throws {
    let server = NerdServer([DictationFixtures.reply(), DictationFixtures.reply(fallback: "self"), DictationFixtures.reply(),
                             DictationFixtures.reply(provider: "self"), DictationFixtures.reply(provider: "self", language: "zu")])
    let settings = store(server)
    await settings.refresh()
    let value = try #require(settings.value?.dictation)
    #expect(value.providers.map(\.id) == ["groq", "self", "nova"] && value.fallback == nil && value.maxSeconds == 90)
    await settings.set(.dictation(.provider("nova")))
    await settings.set(.dictation(.fallback("groq")))
    await settings.set(.dictation(.language("xx")))
    #expect(await server.requests.count == 1)
    await settings.set(.dictation(.fallback("self")))
    #expect(settings.value?.dictation.fallback == "self")
    await settings.set(.dictation(.fallback(nil)))
    #expect(settings.value?.dictation.fallback == nil)
    await settings.set(.dictation(.provider("self")))
    await settings.set(.dictation(.language("zu")))
    #expect(settings.value?.dictation.language == "zu" && settings.error == nil)
    let bodies = await server.requests.compactMap(\.httpBody).map { String(decoding: $0, as: UTF8.self) }
    #expect(bodies == [#"{"sttFallback":"self"}"#, #"{"sttFallback":null}"#, #"{"sttProvider":"self"}"#, #"{"language":"zu"}"#])
  }

  @Test func aLostDictationChoiceIsReadBackAndNeverSentTwice() async {
    let server = NerdServer([DictationFixtures.reply(), ScriptedTranscripts.missing, DictationFixtures.reply(provider: "self")])
    let settings = store(server)
    await settings.refresh()
    await settings.set(.dictation(.provider("self")))
    #expect(settings.value?.dictation.provider == "self" && settings.error == nil)
    #expect(await server.requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
  }

  private func reply(speed: Double) -> HTTPResult {
    let providers = [provider("browser", state: "ready"), provider("not-ready", state: "not-set-up")].joined(separator: ",")
    let json = #"{"data":{"storage":true,"premiumAllowed":true,"sttProvider":"groq","ttsEngine":"browser","callEngine":"call-auto","sttFallback":null,"ttsFallback":null,"callFallback":"call-cascade","language":"auto","voice":"aura","speed":\#(speed),"autoRead":false,"voices":[{"id":"aura","label":"Aura"}],"languages":[{"value":"auto","label":"Automatic"}],"providers":[\#(providers)],"keys":{},"ready":{"stt":{"provider":"groq","ok":false,"state":"not-set-up","reason":"Add a key."},"tts":{"provider":"browser","ok":true,"state":"ready","reason":null},"call":{"provider":"call-auto","ok":true,"state":"ready","reason":null}},"limits":{"maxRecordingSeconds":120,"maxSpeakChars":1800},"cap":{"capMicros":null,"spentMicros":0,"state":"ok"}},"meta":{"requestId":"fixture","contractVersion":"1"}}"#
    return HTTPResult(status: 200, headers: [:], body: Data(json.utf8))
  }

  private func provider(_ id: String, state: String) -> String {
    #"{"id":"\#(id)","kind":"tts","label":"\#(id)","price":"Free","privacy":{"status":"no-processor","note":"On this device."},"ownerOnly":false,"selfHosted":false,"builtIn":true,"optionalCredential":false,"deprecation":null,"caveat":null,"languages":null,"credential":null,"credentialLabel":null,"tokenHelp":null,"fields":[],"setup":{"steps":[],"cost":"Free"},"state":"\#(state)","reason":null,"config":{},"isDefault":false,"isFallback":false}"#
  }
}
