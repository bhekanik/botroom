import BotroomContract
import Foundation

public struct OutboundPhoneClient: Sendable {
  let notifications: NotificationsClient

  public init(http: HTTPClient = URLSessionHTTPClient()) {
    self.notifications = NotificationsClient(http: http)
  }

  public func readSettings(at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    await notifications.send(
      "GET",
      "/api/v1/phone/settings",
      body: Optional<Components.Schemas.OutboundCallRefresh>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundPhoneSettingsEnvelope.self
    ).map(\.data)
  }

  public func updateSettings(
    provider: String? = nil,
    transferNumber: String? = nil,
    disclosurePrefix: String? = nil,
    phoneNumber: String? = nil,
    phoneNumberId: String? = nil,
    voiceId: String? = nil,
    at address: BotroomAddress,
    cookie: String
  ) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/phone/settings",
      body: Components.Schemas.OutboundPhoneSettingsUpdate(
        disclosurePrefix: disclosurePrefix,
        phoneNumber: phoneNumber,
        phoneNumberId: phoneNumberId,
        provider: provider,
        transferNumber: transferNumber,
        voiceId: voiceId
      ),
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundPhoneSettingsEnvelope.self
    ).map(\.data)
  }

  public func setApiKey(
    provider: String? = nil,
    apiKey: String,
    at address: BotroomAddress,
    cookie: String
  ) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/phone/key",
      body: Components.Schemas.OutboundPhoneKeySet(apiKey: apiKey, provider: provider),
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundPhoneSettingsEnvelope.self
    ).map(\.data)
  }

  public func removeApiKey(
    provider: String? = nil,
    at address: BotroomAddress,
    cookie: String
  ) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/phone/key/delete",
      body: Components.Schemas.OutboundPhoneKeyRemove(provider: provider),
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundPhoneSettingsEnvelope.self
    ).map(\.data)
  }

  public func listPhoneNumbers(at address: BotroomAddress, cookie: String) async -> Result<[Components.Schemas.OutboundPhoneNumber], NotificationsFailure> {
    await notifications.send(
      "GET",
      "/api/v1/phone/numbers",
      body: Optional<Components.Schemas.OutboundCallRefresh>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundPhoneNumberListEnvelope.self
    ).map(\.data.numbers)
  }

  public func signUpAgentPhone(
    email: String,
    agentName: String? = "botroom",
    at address: BotroomAddress,
    cookie: String
  ) async -> Result<Components.Schemas.AgentPhoneSignUpReceipt, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/phone/agentphone/signup",
      body: Components.Schemas.AgentPhoneSignUpInput(agentName: agentName, email: email),
      address: address,
      cookie: cookie,
      as: Components.Schemas.AgentPhoneSignUpReceiptEnvelope.self
    ).map(\.data)
  }

  public func verifyAgentPhone(
    verificationId: String,
    otpCode: String,
    at address: BotroomAddress,
    cookie: String
  ) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/phone/agentphone/verify",
      body: Components.Schemas.AgentPhoneVerifyInput(otpCode: otpCode, verificationId: verificationId),
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundPhoneSettingsEnvelope.self
    ).map(\.data)
  }

  public func listCalls(botId: String? = nil, at address: BotroomAddress, cookie: String) async -> Result<[Components.Schemas.OutboundCallRecord], NotificationsFailure> {
    let query = botId.map { "?botId=\(CommandClient.part($0))" } ?? ""
    return await notifications.send(
      "GET",
      "/api/v1/phone/calls\(query)",
      body: Optional<Components.Schemas.OutboundCallRefresh>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundCallListEnvelope.self
    ).map(\.data.calls)
  }

  public func refreshCall(callId: String, at address: BotroomAddress, cookie: String) async -> Result<Components.Schemas.OutboundCallRecord, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/phone/calls/\(NotificationsClient.segment(callId))/refresh",
      body: Components.Schemas.OutboundCallRefresh(),
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundCallRecordEnvelope.self
    ).map(\.data)
  }

  public func controlCall(
    callId: String,
    action: String,
    message: String? = nil,
    transferNumber: String? = nil,
    at address: BotroomAddress,
    cookie: String
  ) async -> Result<Components.Schemas.OutboundCallControlled, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/phone/calls/\(NotificationsClient.segment(callId))/control",
      body: Components.Schemas.OutboundCallControl(
        action: action,
        message: message,
        transferNumber: transferNumber
      ),
      address: address,
      cookie: cookie,
      as: Components.Schemas.OutboundCallControlledEnvelope.self
    ).map(\.data)
  }

  public static func listenRequest(callId: String, address: BotroomAddress, cookie: String) -> URLRequest? {
    let httpURL = address.url("/api/v1/phone/calls/\(NotificationsClient.segment(callId))/listen/ws")
    var components = URLComponents(url: httpURL, resolvingAgainstBaseURL: false)
    let isHTTPS = (components?.scheme ?? "https").lowercased() == "https"
    components?.scheme = isHTTPS ? "wss" : "ws"
    guard let url = components?.url else { return nil }
    var request = URLRequest(url: url)
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue(AppUserAgent.value, forHTTPHeaderField: "User-Agent")
    return request
  }
}
