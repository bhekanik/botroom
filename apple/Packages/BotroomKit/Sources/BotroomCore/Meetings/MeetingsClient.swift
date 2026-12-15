import BotroomContract
import Foundation

public struct MeetingsClient: Sendable {
  let notifications: NotificationsClient
  let http: HTTPClient

  public init(http: HTTPClient = URLSessionHTTPClient()) {
    self.http = http
    self.notifications = NotificationsClient(http: http)
  }

  public func list(botId: String? = nil, at address: BotroomAddress, cookie: String) async -> Result<[Components.Schemas.MeetingRecord], NotificationsFailure> {
    let query = botId.map { "?botId=\(CommandClient.part($0))" } ?? ""
    return await notifications.send(
      "GET",
      "/api/v1/meetings\(query)",
      body: Optional<Components.Schemas.MeetingDelete>.none,
      address: address,
      cookie: cookie,
      as: Components.Schemas.MeetingListEnvelope.self
    ).map(\.data.meetings)
  }

  public func create(
    botId: String,
    title: String?,
    transcript: String,
    durationSec: Int? = nil,
    operationId: String = CommandClient.newOperationId(),
    at address: BotroomAddress,
    cookie: String
  ) async -> Result<Components.Schemas.MeetingRecord, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/meetings",
      body: Components.Schemas.MeetingCreate(
        botId: botId,
        durationSec: durationSec,
        operationId: operationId,
        title: title,
        transcript: transcript
      ),
      address: address,
      cookie: cookie,
      as: Components.Schemas.MeetingCreatedEnvelope.self
    ).map(\.data.meeting)
  }

  public func uploadAudio(
    botId: String,
    title: String?,
    durationSec: Int,
    audio: Data,
    contentType: String = "audio/mp4",
    operationId: String = CommandClient.newOperationId(),
    at address: BotroomAddress,
    cookie: String,
    context: String
  ) async -> Result<Components.Schemas.MeetingRecord, NotificationsFailure> {
    var parts = [
      "botId=\(CommandClient.part(botId))",
      "operationId=\(CommandClient.part(operationId))",
    ]
    if let title, !title.isEmpty { parts.append("title=\(CommandClient.part(title))") }
    if durationSec > 0 { parts.append("durationSec=\(durationSec)") }
    var request = URLRequest(url: address.url("/api/v1/meetings/audio?\(parts.joined(separator: "&"))"))
    request.httpMethod = "POST"
    request.timeoutInterval = 180
    request.setValue(contentType, forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue(context, forHTTPHeaderField: "X-Botroom-Context")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.httpBody = audio
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .failure(.offline) } catch { return .failure(.unreachable) }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      guard let envelope = try? JSONDecoder().decode(Components.Schemas.MeetingCreatedEnvelope.self, from: data) else {
        return .failure(.notBotroom)
      }
      return .success(envelope.data.meeting)
    case .botroomError(let status, let code, _):
      if status == 401 || code == "auth_required" { return .failure(.signedOut) }
      if status == 409 { return .failure(.conflict) }
      return .failure(.refused(code: code))
    case .notBotroom, .authError:
      return .failure(.notBotroom)
    }
  }

  public func delete(meetingId: String, at address: BotroomAddress, cookie: String) async -> Result<Bool, NotificationsFailure> {
    await notifications.send(
      "POST",
      "/api/v1/meetings/\(NotificationsClient.segment(meetingId))/delete",
      body: Components.Schemas.MeetingDelete(),
      address: address,
      cookie: cookie,
      as: Components.Schemas.MeetingDeletedEnvelope.self
    ).map(\.data.deleted)
  }
}
