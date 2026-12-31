import BotroomContract
import Foundation

public struct CallsClient: Sendable {
  let notifications: NotificationsClient
  let http: HTTPClient

  public init(http: HTTPClient = URLSessionHTTPClient()) {
    self.http = http
    self.notifications = NotificationsClient(http: http)
  }

  public func readActive(at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallRecord?, NotificationsFailure> {
    await notifications.send(
      "GET",
      "/api/v1/calls/active",
      body: Optional<Components.Schemas.CallDeviceInput>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallActiveReadEnvelope.self
    ).map(\.data.call)
  }

  public func read(callId: String, at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallRecord, NotificationsFailure> {
    await notifications.send(
      "GET",
      "/api/v1/calls/\(NotificationsClient.segment(callId))",
      body: Optional<Components.Schemas.CallDeviceInput>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallReadEnvelope.self
    ).map(\.data.call)
  }

  public func readDetail(callId: String, at address: BotroomAddress, cookie: String) async -> Result<CallDetail, NotificationsFailure> {
    await notifications.send(
      "GET",
      "/api/v1/calls/\(NotificationsClient.segment(callId))",
      body: Optional<Components.Schemas.CallDeviceInput>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallReadEnvelope.self
    ).map { CallDetail($0.data) }
  }

  public func start(botId: String, chatId: String? = nil, deviceId: String? = nil, at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallRecord, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/calls/start",
      body: Components.Schemas.CallStart(botId: botId, chatId: chatId, deviceId: deviceId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallStartedEnvelope.self
    ).map(\.data.call)
  }

  public func reportRinging(callId: String, deviceId: String? = nil, at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallUpdated, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/calls/\(NotificationsClient.segment(callId))/ringing",
      body: Components.Schemas.CallDeviceInput(deviceId: deviceId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallUpdatedEnvelope.self
    ).map(\.data)
  }

  public func answer(callId: String, deviceId: String, at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallAnswered, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/calls/\(NotificationsClient.segment(callId))/answer",
      body: Components.Schemas.CallAnswer(deviceId: deviceId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallAnsweredEnvelope.self
    ).map(\.data)
  }

  public func decline(callId: String, deviceId: String? = nil, at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallUpdated, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/calls/\(NotificationsClient.segment(callId))/decline",
      body: Components.Schemas.CallDeviceInput(deviceId: deviceId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallUpdatedEnvelope.self
    ).map(\.data)
  }

  public func unanswered(callId: String, deviceId: String? = nil, at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallUpdated, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/calls/\(NotificationsClient.segment(callId))/unanswered",
      body: Components.Schemas.CallDeviceInput(deviceId: deviceId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallUpdatedEnvelope.self
    ).map(\.data)
  }

  public func end(callId: String, reason: String = "completed", at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.CallUpdated, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/calls/\(NotificationsClient.segment(callId))/end",
      body: Components.Schemas.CallEndInput(reason: reason),
      address: address,
      cookie: cookie,
      as: Components.Schemas.CallUpdatedEnvelope.self
    ).map(\.data)
  }

  public func setAccountCalls(_ on: Bool, operationId: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/account/calls",
      body: Components.Schemas.AccountCallsUpdate(on: on, operationId: operationId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.AccountCallsUpdatedEnvelope.self
    ).map(\.data.on)
  }

  public func setBotCalls(_ onNeedsYou: Bool, botId: String, operationId: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/bots/\(NotificationsClient.segment(botId))/calls",
      body: Components.Schemas.BotCallsUpdate(onNeedsYou: onNeedsYou, operationId: operationId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.BotCallsUpdatedEnvelope.self
    ).map(\.data.onNeedsYou)
  }

  public func listBotCalls(botId: String, at address: BotroomAddress, cookie: String) async -> Result<[Components.Schemas.CallRecord], NotificationsFailure> {
    await notifications.send(
      "GET",
      "/api/v1/bots/\(NotificationsClient.segment(botId))/calls",
      body: Optional<Components.Schemas.CallDeviceInput>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.BotCallsListEnvelope.self
    ).map(\.data.calls)
  }

  public func setBotVoice(_ voice: String?, botId: String, operationId: String, at address: BotroomAddress, cookie: String) async -> Result<String?, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/bots/\(NotificationsClient.segment(botId))/voice",
      body: Components.Schemas.BotVoiceUpdate(operationId: operationId, voice: voice),
      address: address,
      cookie: cookie,
      as: Components.Schemas.BotVoiceUpdatedEnvelope.self
    ).map(\.data.voice)
  }

  public func sendRingReceipt(
    callId: String,
    ringReceipt: String,
    status: String,
    error: String? = nil,
    at address: BotroomAddress
  ) async -> Bool {
    struct Body: Encodable {
      let ringReceipt: String
      let status: String
      let error: String?
      let at: Int
    }
    var request = URLRequest(url: address.url("/api/calls/\(NotificationsClient.segment(callId))/ring-receipt"))
    request.httpMethod = "POST"
    request.timeoutInterval = 8
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.httpBody = try? JSONEncoder().encode(
      Body(ringReceipt: ringReceipt, status: status, error: error, at: Int(Date().timeIntervalSince1970 * 1000))
    )
    guard let result = try? await http.send(request) else { return false }
    return (200..<300).contains(result.status)
  }
}
