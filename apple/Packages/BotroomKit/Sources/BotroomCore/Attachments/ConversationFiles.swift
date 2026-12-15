import Foundation
import Observation

public struct ConversationFile: Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let status: String
  public let mime: String

  public var isLive: Bool { ["ready", "linked"].contains(status) }
  public var canPreviewPDF: Bool { isLive && (name.lowercased().hasSuffix(".pdf") || mime.lowercased() == "application/pdf") }

  public func previewPDF(_ file: OpenedFile) -> OpenedFile? {
    guard canPreviewPDF, file.data.starts(with: "%PDF-".utf8) else { return nil }
    if file.name.lowercased().hasSuffix(".pdf") { return file }
    return OpenedFile(name: file.name + ".pdf", data: file.data)
  }

  public var attachment: MessageAttachment { MessageAttachment(id: id, name: name, mime: mime, bytes: 0, status: status) }

  static func decode(_ body: Data, chatId: String) -> [ConversationFile]? {
    guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let data = root["data"] as? [String: Any],
          data["attachments"] is [Any] else { return nil }
    return JSON.objects(data["attachments"]).compactMap { row in
      guard let id = JSON.string(row["id"]), row["chatId"] as? String == chatId, let name = row["name"] as? String, let status = row["status"] as? String else { return nil }
      return ConversationFile(id: id, name: name, status: status, mime: row["mime"] as? String ?? "")
    }
  }
}

@MainActor @Observable
public final class ConversationFilesStore {
  public let chatId: String
  public private(set) var deleting: String?
  public var files: [ConversationFile]? { readback.value }
  public var error: String? { readback.error }
  public var busy: Bool { readback.busy }
  public var fresh: Bool { readback.fresh }

  nonisolated static let unreadable = "Could not read this conversation’s files. Try again."
  nonisolated static let unconfirmed = "Botroom did not confirm the deletion. Try again."
  static let unreadableFile = "Could not download this file. Try again."

  private let address: BotroomAddress
  private let cookie: String
  private let client: AttachmentClient
  private let isCurrent: @MainActor () -> Bool
  private let readback: PreferenceReadback<[ConversationFile]>

  init(chatId: String, address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool,
       onSignedOut: @escaping @MainActor () -> Void) {
    self.chatId = chatId
    self.address = address
    self.cookie = cookie
    self.client = AttachmentClient(http: http)
    self.isCurrent = isCurrent
    readback = PreferenceReadback(unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await Self.read(chatId, http: http, address: address, cookie: cookie)
    }
  }

  public func refresh() async { await readback.refresh() }

  @discardableResult public func delete(_ file: ConversationFile) async -> ChangeOutcome {
    guard deleting == nil else { return .dropped }
    deleting = file.id
    defer { deleting = nil }
    if !readback.fresh, !readback.busy { await readback.refresh() }
    await readback.settle()
    guard readback.canChange else { return .refused(readback.error ?? PreferenceRequest.unreachable) }
    guard files?.first(where: { $0.id == file.id })?.isLive == true else { return .done }
    return await readback.change(unconfirmed: Self.unconfirmed, send: {
      await client.remove(address, cookie: cookie, chatId: chatId, attachmentId: file.id)
    }, landed: {
      guard case .value(let now) = await Self.read(chatId, http: client.http, address: address, cookie: cookie) else { return nil }
      return now.first { $0.id == file.id }?.isLive != true
    }).0
  }

  public func download(_ file: ConversationFile) async -> OutputRead<OpenedFile> {
    let data = await client.content(address, cookie: cookie, attachment: file.attachment)
    guard isCurrent() else { return .dropped }
    return data.map { .value(OpenedFile(name: BotOutputs.safeName(file.name), data: $0)) } ?? .failed(Self.unreadableFile)
  }

  private nonisolated static func read(_ chatId: String, http: any HTTPClient, address: BotroomAddress, cookie: String) async -> PreferenceReply<[ConversationFile]> {
    var parts = URLComponents()
    parts.path = "/api/v1/workspace"
    parts.queryItems = [URLQueryItem(name: "chat", value: chatId), URLQueryItem(name: "transcript", value: "none")]
    parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    return await PreferenceRequest(path: parts.string ?? "/api/v1/workspace").reply(http, address: address, cookie: cookie, unreadable: unreadable) {
      ConversationFile.decode($0, chatId: chatId)
    }
  }
}
