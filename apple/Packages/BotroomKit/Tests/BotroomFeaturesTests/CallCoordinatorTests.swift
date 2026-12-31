import AVFoundation
import Foundation
import Testing
@testable import BotroomCore
@testable import BotroomFeatures

private final class CallTestHTTPClient: HTTPClient, @unchecked Sendable {
  private let lock = NSLock()
  private var responses: [String: HTTPResult] = [:]
  private(set) var paths: [String] = []

  func set(_ methodAndPath: String, status: Int = 200, json: String) {
    lock.withLock {
      responses[methodAndPath] = HTTPResult(status: status, headers: ["content-type": "application/json"], body: Data(json.utf8))
    }
  }

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let key = "\(request.httpMethod ?? "GET") \(request.url?.path ?? "")"
    let found = lock.withLock { () -> HTTPResult? in
      paths.append(key)
      return responses[key]
    }
    return found ?? HTTPResult(status: 404, headers: [:], body: Data(#"{"error":{"code":"not_found","message":"missing"}}"#.utf8))
  }
}

private final class CallTestAudio: VoiceModeAudio, @unchecked Sendable {
  var permission: MicrophonePermission { .granted }
  var supportsRealtimeStreaming: Bool { true }
  func requestPermission() async -> Bool { true }
  func open(capture: @escaping @Sendable (AVAudioPCMBuffer) -> Void, ended: @escaping @Sendable (VoiceAudioEnd) -> Void) async throws(DictationRecorderFailure) {}
  func listen(_ on: Bool) {}
  func close() {}
  func play(_ data: Data, rate: Double) async throws(ReadAloudFailure) {}
  func speak(_ text: String, voice: String?, rate: Double) async throws(ReadAloudFailure) {}
  func pausePlayback() {}
  func resumePlayback() {}
  func stopPlayback() {}
  func setRate(_ rate: Double) {}
}

private final class CallTestTransport: RealtimeCallTransport, @unchecked Sendable {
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

@MainActor
@Suite struct CallCoordinatorTests {
  private func wait(_ what: String, _ done: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(5)
    while !done() {
      guard ContinuousClock.now < deadline else {
        Issue.record("Timed out waiting for \(what)")
        return
      }
      try await Task.sleep(for: .milliseconds(20))
    }
  }

  @Test func bindVoiceStartsStopsAndMutesWithoutMountedConversationView() async throws {
    let address = try BotroomAddress.parse("https://botroom.example.com")
    let accountRecord = Account(id: "u1", name: "Alex", email: "alex@example.com")
    let profile = ConnectionProfile(address: address, account: accountRecord)
    let vault = MemorySessionVault()
    try vault.write("session-token", origin: address.originHeader, accountId: accountRecord.id)
    let profiles = MemoryProfileStore(StoredProfiles(active: profile, lastAddress: address, allowServices: true))

    let http = CallTestHTTPClient()
    http.set("POST /api/v1/calls/start", json: #"{"data":{"call":{"id":"call-1","botId":"pa","botName":"PA","chatId":"chat-1","trigger":"user_call","target":"user:call-1","status":"answered","createdAt":1700000000000}},"meta":{"requestId":"r1","contractVersion":"1"}}"#)
    http.set("POST /api/v1/calls/call-1/end", json: #"{"data":{"changed":true,"call":{"id":"call-1","botId":"pa","botName":"PA","chatId":"chat-1","trigger":"user_call","target":"user:call-1","status":"ended","endReason":"completed","createdAt":1700000000000,"endedAt":1700000010000}},"meta":{"requestId":"r2","contractVersion":"1"}}"#)

    let account = AccountStore(auth: AuthClient(http: http), vault: vault, profiles: profiles, currentBuild: "202612180000", allowLoopbackHTTP: false)
    let cacheBase = FileManager.default.temporaryDirectory.appending(path: "call-tests-\(UUID().uuidString)")
    var createdTransport: CallTestTransport?
    let hub = RoomHub(account: account) { p, cookie in
      let room = RoomStore(profile: p, cookie: cookie, client: RosterClient(http: http), cache: RosterCache(base: cacheBase), isCurrent: { account.currentProfile == p }) {}
      room.voicePreferences.voiceMode.makeAudio = { CallTestAudio() }
      room.voicePreferences.voiceMode.makeRealtime = { chatId, handlers in
        let transport = CallTestTransport(chatId: chatId, handlers: handlers)
        createdTransport = transport
        return transport
      }
      return room
    }

    let calls = CallCoordinator(account: account, client: CallsClient(http: http))
    calls.bindVoice(to: hub)

    let started = await calls.startOutgoingCall(botId: "pa", botName: "PA", chatId: "chat-1")
    #expect(started)
    try await wait("voice mode live") {
      hub.room?.voicePreferences.voiceMode.activeEngine == "fish-realtime"
    }
    let transport = try #require(createdTransport)
    #expect(transport.chatId == "chat-1")
    #expect(transport.started)
    #expect(transport.muteChanges == [false])

    calls.setMuted(true)
    #expect(transport.muteChanges == [false, true])
    calls.setMuted(false)
    #expect(transport.muteChanges == [false, true, false])

    transport.handlers.onClosed(nil)
    try await wait("call ended after remote close") { !calls.isCallActive }
    #expect(transport.closed)
    #expect(calls.lastEndedCall?.callId == "call-1")
  }

  @Test func readDetailReturnsTheSavedTranscriptAndReportsAMissingCall() async throws {
    let address = try BotroomAddress.parse("https://botroom.example.com")
    let http = CallTestHTTPClient()
    let call = #""call":{"id":"call-1","botId":"pa","botName":"PA","chatId":"chat-1","trigger":"schedule","target":"s1","status":"ended","createdAt":1700000000000,"durationSec":75,"hasTranscript":true}"#
    let meta = #""meta":{"requestId":"11111111-1111-4111-8111-111111111111","contractVersion":"1"}"#
    http.set("GET /api/v1/calls/call-1", json: #"{"data":{\#(call),"transcript":[{"role":"assistant","text":"Ready for your briefing?","at":1700000001000},{"role":"user","text":"Yes.","at":0}]},\#(meta)}"#)
    http.set("GET /api/v1/calls/call-2", json: #"{"data":{\#(call)},\#(meta)}"#)
    let client = CallsClient(http: http)

    let detail = try await client.readDetail(callId: "call-1", at: address, cookie: "session").get()
    #expect(detail.durationSeconds == 75)
    #expect(detail.turns.map(\.isPerson) == [false, true])
    #expect(detail.turns.map(\.text) == ["Ready for your briefing?", "Yes."])
    #expect(detail.turns.map(\.at) == [Date(timeIntervalSince1970: 1_700_000_001), nil])
    #expect(try await client.readDetail(callId: "call-2", at: address, cookie: "session").get().turns.isEmpty)
    guard case .failure = await client.readDetail(callId: "missing", at: address, cookie: "session") else {
      Issue.record("A missing call must fail")
      return
    }
  }
}
