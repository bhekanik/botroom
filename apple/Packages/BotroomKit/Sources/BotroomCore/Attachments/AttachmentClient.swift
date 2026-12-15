import BotroomContract
import Foundation

struct AttachmentReceipt: Sendable, Equatable {
  let truncated: Bool
  let expires: Date
}

enum AttachmentUploadResult: Sendable, Equatable {
  case stored(AttachmentReceipt)
  case refused(String)
  case unknown
  case signedOut
}

struct AttachmentClient: Sendable {
  let http: HTTPClient

  func upload(_ address: BotroomAddress, cookie: String, chatId: String, attachment: DraftAttachment, data: Data) async -> AttachmentUploadResult {
    var path = URLComponents()
    path.percentEncodedPath = "/api/v1/chats/\(CommandClient.part(chatId))/attachments"
    path.queryItems = [URLQueryItem(name: "operationId", value: attachment.attachmentId), URLQueryItem(name: "name", value: attachment.name)]
    path.percentEncodedQuery = path.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    guard let suffix = path.string, let url = URL(string: address.originHeader + suffix) else { return .unknown }
    var request = authorized(url, address: address, cookie: cookie)
    request.httpMethod = "POST"
    request.timeoutInterval = 60
    request.setValue(attachment.mime, forHTTPHeaderField: "Content-Type")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.httpBody = data
    guard let result = try? await http.send(request) else { return .unknown }
    switch ServerReply.v1(status: result.status, body: result.body) {
    case .ok(let body):
      guard let receipt = (try? JSONDecoder().decode(Components.Schemas.AttachmentEnvelope.self, from: body))?.data,
            receipt.attachmentId == attachment.attachmentId, receipt.chatId == chatId, ["ready", "linked"].contains(receipt.status) else { return .unknown }
      return .stored(AttachmentReceipt(truncated: receipt.truncated ?? false, expires: Date(timeIntervalSince1970: receipt.expires / 1000)))
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      return [400, 403, 404, 409, 413, 415, 422].contains(status) ? .refused(message) : .unknown
    case .notBotroom, .authError:
      return .unknown
    }
  }

  @discardableResult
  func delete(_ address: BotroomAddress, cookie: String, chatId: String, attachmentId: String) async -> Bool {
    let url = address.url("/api/v1/chats/\(CommandClient.part(chatId))/attachments/\(CommandClient.part(attachmentId))/delete")
    var request = authorized(url, address: address, cookie: cookie)
    request.httpMethod = "POST"
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    guard let result = try? await http.send(request) else { return false }
    if case .ok = ServerReply.v1(status: result.status, body: result.body) { return true }
    return false
  }

  func remove(_ address: BotroomAddress, cookie: String, chatId: String, attachmentId: String) async -> ChangeReply<Bool> {
    let url = address.url("/api/v1/chats/\(CommandClient.part(chatId))/attachments/\(CommandClient.part(attachmentId))/delete")
    var request = authorized(url, address: address, cookie: cookie)
    request.httpMethod = "POST"
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    guard let result = try? await http.send(request) else { return .lost(PreferenceRequest.unreachable) }
    return PreferenceRequest.changeReply(ServerReply.v1(status: result.status, body: result.body), unreadable: ConversationFilesStore.unconfirmed) { _ in true }
  }

  func content(_ address: BotroomAddress, cookie: String, attachment: MessageAttachment) async -> Data? {
    let request = authorized(address.url("/api/v1/resources/attachment:\(CommandClient.part(attachment.id))/content"), address: address, cookie: cookie)
    guard let result = try? await http.send(request), result.status == 200, !result.body.isEmpty,
          result.body.count <= AttachmentLimits.fileBytes else { return nil }
    return result.body
  }

  private func authorized(_ url: URL, address: BotroomAddress, cookie: String) -> URLRequest {
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    return request
  }
}

actor AttachmentUploadLine {
  static let shared = AttachmentUploadLine()
  private var busy = false
  private var waiting: [CheckedContinuation<Void, Never>] = []

  func run<T: Sendable>(_ work: @Sendable () async -> T) async -> T {
    if busy { await withCheckedContinuation { waiting.append($0) } } else { busy = true }
    let value = await work()
    if waiting.isEmpty { busy = false } else { waiting.removeFirst().resume() }
    return value
  }
}
