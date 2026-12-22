import BotroomContract
import Foundation

public struct SubmitReceipt: Sendable, Equatable {
  public let operationId: String
  public let execution: String
  public let runId: String?
  public let errorCode: String?

  public var isTerminal: Bool { ["succeeded", "failed", "cancelled", "interrupted"].contains(execution) }

  static func decode(_ body: Data) -> SubmitReceipt? {
    if let envelope = try? JSONDecoder().decode(Components.Schemas.OperationEnvelope.self, from: body) {
      let data = envelope.data
      let runId: String? = switch data.native {
      case .case1(let run): run.runId
      case .case2: nil
      }
      return SubmitReceipt(operationId: data.operationId, execution: data.execution, runId: runId, errorCode: data.errorCode)
    }
    return nil
  }
}

public enum DeskOpenResult: Sendable, Equatable { case opened(String), failed, signedOut }

public enum SubmitResult: Sendable, Equatable {
  case accepted(SubmitReceipt)
  case refused(message: String)
  case tooMany(retryAfter: Int)
  case unknown
  case offline
  case signedOut
}

public enum OperationRead: Sendable, Equatable {
  case receipt(SubmitReceipt)
  case notFound
  case failed
  case signedOut
}

public enum StopResult: Sendable, Equatable {
  case receipt(status: String)
  case refused(String)
  case unknown
  case signedOut
}

public enum StopOperationRead: Sendable, Equatable {
  case receipt(status: String)
  case notFound
  case failed
  case signedOut
}

public typealias RunDetails = Components.Schemas.RunDetailsEnvelope.DataPayload

public enum RunDetailsRead: Sendable, Equatable {
  case details(RunDetails)
  case notFound, failed, signedOut
}

public struct CommandClient: Sendable {
  let http: HTTPClient
  public init(http: HTTPClient = URLSessionHTTPClient()) { self.http = http }

  public func openDesk(_ address: BotroomAddress, cookie: String, botId: String) async -> DeskOpenResult {
    let body = try? JSONEncoder().encode(Components.Schemas.DeskOpen(botId: botId, operationId: Self.newOperationId()))
    guard let result = try? await http.send(post(address, cookie: cookie, path: "/api/v1/desks", body: body)) else { return .failed }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      guard let envelope = try? JSONDecoder().decode(Components.Schemas.DeskEnvelope.self, from: data) else { return .failed }
      return .opened(envelope.data.chatId)
    case .botroomError(let status, let code, _):
      return status == 401 || code == "auth_required" ? .signedOut : .failed
    case .notBotroom, .authError: return .failed
    }
  }

  public static func submitBody(operationId: String, text: String, replyTo: MessageReference? = nil, attachmentIds: [String] = []) -> Data {
    (try? JSONEncoder().encode(Components.Schemas.SubmitMessage(attachmentIds: attachmentIds.isEmpty ? nil : attachmentIds, operationId: operationId, replyTo: replyTo.map { .init(entryId: $0.entryId, messageIndex: $0.messageIndex) }, text: text))) ?? Data()
  }

  public func submit(_ address: BotroomAddress, cookie: String, chatId: String, body: Data) async -> SubmitResult {
    let request = post(address, cookie: cookie, path: "/api/v1/chats/\(Self.part(chatId))/messages", body: body)
    let result: HTTPResult
    do { result = try await http.send(request) } catch .offline { return .offline } catch { return .unknown }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      guard let receipt = SubmitReceipt.decode(data),
            let submitted = try? JSONDecoder().decode(Components.Schemas.SubmitMessage.self, from: body),
            receipt.operationId == submitted.operationId else { return .unknown }
      return .accepted(receipt)
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      if status == 429 {
        let header = result.headers.first { $0.key.caseInsensitiveCompare("Retry-After") == .orderedSame }?.value
        return .tooMany(retryAfter: header.flatMap(Int.init) ?? 5)
      }
      if [400, 403, 413, 422].contains(status) { return .refused(message: message) }
      return .unknown
    case .notBotroom, .authError:
      return .unknown
    }
  }

  public func readOperation(_ address: BotroomAddress, cookie: String, operationId: String) async -> OperationRead {
    var request = URLRequest(url: address.url("/api/v1/operations/\(Self.part(operationId))"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    guard let result = try? await http.send(request) else { return .failed }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      guard let receipt = SubmitReceipt.decode(data), receipt.operationId == operationId else { return .failed }
      return .receipt(receipt)
    case .botroomError(let status, let code, _):
      if status == 401 || code == "auth_required" { return .signedOut }
      return status == 404 || code == "not_found" ? .notFound : .failed
    case .notBotroom, .authError:
      return .failed
    }
  }

  public func readStopOperation(_ address: BotroomAddress, cookie: String, operationId: String) async -> StopOperationRead {
    var request = URLRequest(url: address.url("/api/v1/operations/\(Self.part(operationId))"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    guard let result = try? await http.send(request) else { return .failed }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      struct Envelope: Decodable { let data: Components.Schemas.RunStopReceipt }
      guard let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
            envelope.data.operationId == operationId else { return .failed }
      return .receipt(status: envelope.data.status)
    case .botroomError(let status, let code, _):
      if status == 401 || code == "auth_required" { return .signedOut }
      return status == 404 || code == "not_found" ? .notFound : .failed
    case .notBotroom, .authError:
      return .failed
    }
  }

  public static func stopBody(operationId: String, expectedRevision: Int? = nil) -> Data {
    (try? JSONEncoder().encode(Components.Schemas.RunStop(expectedRevision: expectedRevision, operationId: operationId))) ?? Data()
  }

  public func stop(_ address: BotroomAddress, cookie: String, runId: String, operationId: String) async -> StopResult {
    await stop(address, cookie: cookie, runId: runId, body: Self.stopBody(operationId: operationId))
  }

  func stop(_ address: BotroomAddress, cookie: String, runId: String, body: Data) async -> StopResult {
    let request = post(address, cookie: cookie, path: "/api/v1/runs/\(Self.part(runId))/stop", body: body)
    guard let result = try? await http.send(request) else { return .unknown }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      struct Envelope: Decodable { let data: Components.Schemas.RunStopReceipt }
      guard let receipt = try? JSONDecoder().decode(Envelope.self, from: data) else { return .unknown }
      return receipt.data.status == "unknown" || receipt.data.status == "pending"
        ? .unknown
        : .receipt(status: receipt.data.status)
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      return status == 404 || status == 409 ? .refused(message) : .unknown
    case .notBotroom, .authError:
      return .unknown
    }
  }

  public func details(_ address: BotroomAddress, cookie: String, runId: String) async -> RunDetailsRead {
    var request = URLRequest(url: address.url("/api/v1/runs/\(Self.part(runId))/details"))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    guard let result = try? await http.send(request) else { return .failed }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let data):
      guard let envelope = try? JSONDecoder().decode(Components.Schemas.RunDetailsEnvelope.self, from: data) else { return .failed }
      return .details(envelope.data)
    case .botroomError(let status, let code, _):
      if status == 401 || code == "auth_required" { return .signedOut }
      return status == 404 ? .notFound : .failed
    case .notBotroom, .authError:
      return .failed
    }
  }

  public static func newOperationId() -> String { UUID().uuidString.lowercased() }

  private func post(_ address: BotroomAddress, cookie: String, path: String, body: Data?) -> URLRequest {
    var request = URLRequest(url: address.url(path))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue(ClientSurface.current, forHTTPHeaderField: "X-Botroom-Surface")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    request.httpBody = body
    return request
  }

  static func part(_ id: String) -> String {
    id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/?#"))) ?? id
  }
}
