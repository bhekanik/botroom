import BotroomContract
import Foundation

public enum NotificationsFailure: Error, Equatable, Sendable {
  case signedOut
  case offline
  case unreachable
  case notBotroom
  case unavailable
  case conflict
  case refused(code: String)
  case muteRefused(message: String)
}

public struct NotificationsClient: Sendable {
  let http: HTTPClient

  public init(http: HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func register(_ device: Components.Schemas.DeviceRegister, at address: BotroomAddress, cookie: String) async -> Result<String, NotificationsFailure> {
    await send("POST", "/api/v1/devices", body: device, address: address, cookie: cookie,
               as: Components.Schemas.DeviceRegisteredEnvelope.self).map(\.data.id)
  }

  public func remove(deviceId: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await send("POST", "/api/v1/devices/remove", body: Components.Schemas.DeviceRemove(id: deviceId), address: address, cookie: cookie,
               as: Components.Schemas.DeviceRemovedEnvelope.self).map(\.data.removed)
  }

  public func test(deviceId: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await send("POST", "/api/v1/devices/test", body: Components.Schemas.DeviceTest(id: deviceId), address: address, cookie: cookie,
               as: Components.Schemas.DeviceTestedEnvelope.self).map(\.data.delivered)
  }

  public func registerLiveActivity(id: String, token: String, environment: String, work: FollowedWork, at address: BotroomAddress, cookie: String) async -> Result<String, NotificationsFailure> {
    let body = Components.Schemas.LiveActivityRegister(activityId: id, botId: work.botId, chatId: work.chatId, environment: environment,
                                                       startedAt: Int(work.startedAt.timeIntervalSince1970 * 1000), token: token)
    return await send("POST", "/api/v1/live-activities", body: body, address: address, cookie: cookie,
               as: Components.Schemas.LiveActivityRegisteredEnvelope.self).map(\.data.id)
  }

  public func endLiveActivity(id: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await send("POST", "/api/v1/live-activities/end", body: Components.Schemas.LiveActivityEnd(activityId: id), address: address, cookie: cookie,
               as: Components.Schemas.LiveActivityEndedEnvelope.self).map(\.data.ended)
  }

  public func setMuted(_ muted: Bool, botId: String, operationId: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await exchange("POST", "/api/v1/bots/\(Self.segment(botId))/notifications",
                   body: Components.Schemas.BotNotificationsUpdate(muted: muted, operationId: operationId), address: address, cookie: cookie).flatMap { reply in
      switch reply {
      case .ok(let data):
        guard let envelope = try? JSONDecoder().decode(Components.Schemas.BotNotificationsUpdatedEnvelope.self, from: data) else {
          return .failure(.notBotroom)
        }
        return .success(envelope.data.muted)
      case .botroomError(let status, let code, let message):
        if status == 401 || code == "auth_required" { return .failure(.signedOut) }
        return .failure(.muteRefused(message: message))
      case .notBotroom, .authError:
        return .failure(.notBotroom)
      }
    }
  }

  public func readApproval(_ approvalId: String, at address: BotroomAddress, cookie: String, timeout: TimeInterval? = nil) async -> Result<Components.Schemas.ApprovalView, NotificationsFailure> {
    await send("GET", "/api/v1/approvals/\(Self.segment(approvalId))", body: Optional<Components.Schemas.DeviceTest>.none, address: address, cookie: cookie,
               timeout: timeout, as: Components.Schemas.ApprovalViewEnvelope.self).map(\.data)
  }

  public func decide(_ approvalId: String, _ decision: Components.Schemas.ApprovalDecision, at address: BotroomAddress, cookie: String, timeout: TimeInterval? = nil) async -> Result<Components.Schemas.ApprovalDecisionReceipt, NotificationsFailure> {
    await send("POST", "/api/v1/approvals/\(Self.segment(approvalId))/decision", body: decision, address: address, cookie: cookie,
               timeout: timeout, as: Components.Schemas.ApprovalDecisionEnvelope.self).map(\.data)
  }

  func send<Body: Encodable, Reply: Decodable>(_ method: String, _ path: String, body: Body?, address: BotroomAddress, cookie: String,
                                               timeout: TimeInterval? = nil, as reply: Reply.Type) async -> Result<Reply, NotificationsFailure> {
    await sendData(method, path, body: body, address: address, cookie: cookie, timeout: timeout).flatMap { data in
      guard let decoded = try? JSONDecoder().decode(Reply.self, from: data) else { return .failure(.notBotroom) }
      return .success(decoded)
    }
  }

  func sendData<Body: Encodable>(_ method: String, _ path: String, body: Body?, address: BotroomAddress, cookie: String,
                                 timeout: TimeInterval? = nil) async -> Result<Data, NotificationsFailure> {
    await exchange(method, path, body: body, address: address, cookie: cookie, timeout: timeout).flatMap { reply in
      switch reply {
      case .ok(let data):
        return .success(data)
      case .botroomError(let status, let code, _):
        if status == 401 || code == "auth_required" { return .failure(.signedOut) }
        if status == 409 || code == "idempotency_conflict" { return .failure(.conflict) }
        if status == 503 || code == "unavailable" { return .failure(.unavailable) }
        return .failure(.refused(code: code))
      case .notBotroom, .authError:
        return .failure(.notBotroom)
      }
    }
  }

  func exchange<Body: Encodable>(_ method: String, _ path: String, body: Body?, address: BotroomAddress, cookie: String,
                                 timeout: TimeInterval? = nil) async -> Result<ServerReply, NotificationsFailure> {
    var request = URLRequest(url: address.url(path))
    request.httpMethod = method
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue(ClientSurface.current, forHTTPHeaderField: "X-Botroom-Surface")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    if let timeout { request.timeoutInterval = timeout }
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      guard let data = try? JSONEncoder().encode(body) else { return .failure(.refused(code: "invalid_input")) }
      request.httpBody = data
    }
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .failure(.offline) } catch { return .failure(.unreachable) }
    return .success(ServerReply.v1(status: result.status, body: result.body))
  }

  static func segment(_ id: String) -> String {
    id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/?#"))) ?? id
  }
}
