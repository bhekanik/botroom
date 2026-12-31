import Foundation
import Testing
@testable import BotroomCore

private actor WhatsAppServer: HTTPClient {
  var status = "disconnected"
  var connected = false
  var ownerPhone: String?
  var botPhone: String?
  var defaultBotId: String?
  var voiceReplies = "auto"
  var followUps = true
  var qr: String?
  var pairingCode: String?
  var pairingMode: String?
  var lastError: String?
  var lastConnectedAt: String?
  var lastMessageAt: String?
  var testCount = 0
  var requests: [(path: String, body: String)] = []
  var loseNextTestReply = false

  func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult {
    let path = request.url?.path ?? ""
    let bodyText = request.httpBody.flatMap { String(data: $0, encoding: .utf8) } ?? ""
    requests.append((path, bodyText))
    switch path {
    case "/api/v1/whatsapp/pair":
      let json = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      ownerPhone = json?["ownerPhone"] as? String
      pairingMode = json?["mode"] as? String ?? "qr"
      status = "pairing"
      connected = false
      if pairingMode == "code" {
        botPhone = json?["botPhone"] as? String
        pairingCode = "ABCD1234"
        qr = nil
      } else {
        qr = "2@fixture-qr-payload"
        pairingCode = nil
      }
      return response(snapshotJSON())
    case "/api/v1/whatsapp/recipient":
      let json = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      if let phone = json?["ownerPhone"] as? String { ownerPhone = phone }
      if let json, json.keys.contains("defaultBotId") {
        defaultBotId = json["defaultBotId"] as? String
      }
      if let choice = json?["voiceReplies"] as? String { voiceReplies = choice }
      if let enabled = json?["followUps"] as? Bool { followUps = enabled }
      return response(snapshotJSON())
    case "/api/v1/whatsapp/test":
      testCount += 1
      lastMessageAt = "2026-12-21T20:10:0\(testCount)Z"
      if loseNextTestReply {
        loseNextTestReply = false
        throw .unreachable
      }
      return response(#"{"status":"sent","to":"+447700900123","from":"+447700900456","chunks":1,"messageIds":["msg-1"]}"#)
    case "/api/v1/whatsapp/disconnect":
      status = "disconnected"
      connected = false
      qr = nil
      pairingCode = nil
      pairingMode = nil
      return response(snapshotJSON())
    default:
      return response(snapshotJSON())
    }
  }

  func markConnected(
    botPhone: String = "+447700900456",
    lastError: String? = nil,
    lastConnectedAt: String? = "2026-12-23T12:00:00.000Z"
  ) {
    status = "connected"
    connected = true
    self.botPhone = botPhone
    self.lastError = lastError
    self.lastConnectedAt = lastConnectedAt
    qr = nil
    pairingCode = nil
  }

  func setStatus(_ next: String, lastError: String? = nil) {
    status = next
    connected = next == "connected"
    self.lastError = lastError
  }

  func setLoseNextTestReply(_ value: Bool) {
    loseNextTestReply = value
  }

  private func snapshotJSON() -> String {
    func field(_ value: String?) -> String {
      guard let value else { return "null" }
      return "\"\(value)\""
    }
    return """
    {"storage":true,"connected":\(connected),"status":"\(status)",
     "ownerPhone":\(field(ownerPhone)),"botPhone":\(field(botPhone)),
     "defaultBotId":\(field(defaultBotId)),"voiceReplies":"\(voiceReplies)","followUps":\(followUps),"qr":\(field(qr)),
     "pairingCode":\(field(pairingCode)),"pairingMode":\(field(pairingMode)),
     "lastError":\(field(lastError)),"lastConnectedAt":\(field(lastConnectedAt)),"lastMessageAt":\(field(lastMessageAt))}
    """
  }

  private func response(_ data: String) -> HTTPResult {
    let body = #"{"data":\#(data),"meta":{"requestId":"test","contractVersion":"1"}}"#
    return HTTPResult(status: 200, headers: [:], body: Data(body.utf8))
  }
}

@MainActor
@Suite struct WhatsAppStoreTests {
  private func makeStore(_ server: WhatsAppServer) throws -> WhatsAppStore {
    let account = ServiceAccount(
      address: try BotroomAddress.parse("botroom.example.com"),
      cookie: "fixture",
      http: server,
      isCurrent: { true },
      onSignedOut: { Issue.record("Unexpected sign-out") }
    )
    return WhatsAppStore(account)
  }

  @Test func qrAndCodePairingFormatAndTransitionCleanly() async throws {
    let server = WhatsAppServer()
    let store = try makeStore(server)
    await store.page.refresh()
    #expect(store.value?.status == "disconnected")
    #expect(store.value?.showsSetupForm == true)
    #expect(store.value?.tool.value == "Not set up")

    #expect(await store.pair(ownerPhone: " +447700900123 ", mode: "qr"))
    #expect(store.value?.isPairing == true)
    #expect(store.value?.qr == "2@fixture-qr-payload")
    #expect(store.value?.heading == "Scan QR code")
    #expect(store.value?.tool.value == "Pairing…")

    #expect(await store.disconnect())
    #expect(store.value?.status == "disconnected")

    #expect(await store.pair(ownerPhone: "+447700900123", mode: "code", botPhone: "+447700900456"))
    #expect(store.value?.formattedPairingCode == "ABCD-1234")
    #expect(store.value?.rawPairingCode == "ABCD1234")
    #expect(store.value?.heading == "Enter pairing code")
  }

  @Test func connectedWarningsTimestampsAndReconnectingStatusSurfaceCleanly() async throws {
    let server = WhatsAppServer()
    await server.markConnected(lastError: "Some messages could not be decrypted.")
    let store = try makeStore(server)
    await store.page.refresh()
    #expect(store.value?.connectionWarning == "Some messages could not be decrypted.")
    #expect(store.value?.lastConnectedDate != nil)
    #expect(store.value?.tool.help?.contains("could not be decrypted") == true)

    await server.setStatus("reconnecting", lastError: "Reconnecting to WhatsApp…")
    await store.page.refresh()
    #expect(store.value?.tool.value == "Reconnecting…")
    #expect(store.value?.connectionWarning == nil)
  }

  @Test func recipientDefaultBotAndTestMessageRoundTrip() async throws {
    let server = WhatsAppServer()
    await server.markConnected()
    let store = try makeStore(server)
    await store.page.refresh()
    #expect(store.value?.connected == true)
    #expect(store.value?.tone == .online)
    #expect(store.value?.tool.value == "+447700900456")

    #expect(await store.updateRecipient("+447700900123"))
    #expect(store.value?.ownerPhone == "+447700900123")

    #expect(await store.updateDefaultBot("bot-1"))
    #expect(store.value?.defaultBotId == "bot-1")

    #expect(await store.updateDefaultBot(nil))
    #expect(store.value?.defaultBotId == nil)
    let clearRequest = try #require(await server.requests.last)
    #expect(clearRequest.path == "/api/v1/whatsapp/recipient")
    #expect(clearRequest.body == #"{"defaultBotId":null}"#)

    #expect(await store.updateVoiceReplies("always"))
    #expect(store.value?.voiceReplies == "always")
    let voiceRequest = try #require(await server.requests.last)
    #expect(voiceRequest.body == #"{"voiceReplies":"always"}"#)
    #expect(await store.updateFollowUps(false))
    #expect(store.value?.followUps == false)
    let updatesRequest = try #require(await server.requests.last)
    #expect(updatesRequest.body == #"{"followUps":false}"#)
    #expect(store.value?.voiceReplies == "always")

    #expect(await store.sendTest())
    #expect(store.testSentMessage == "Test message sent to +447700900123.")

    await server.setLoseNextTestReply(true)
    #expect(await store.sendTest())
    #expect(store.testSentMessage == "Test message sent to +447700900123.")
  }
}
