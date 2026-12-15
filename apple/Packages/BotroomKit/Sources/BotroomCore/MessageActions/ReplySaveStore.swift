import BotroomContract
import CryptoKit
import Foundation
import Observation

public enum ReplySave: Sendable, Equatable {
  case saved(String)
  case libraryFull(String)
  case alreadyRemembered(String)
  case failed(String)
  case dropped
}

@MainActor @Observable
public final class ReplySaveStore {
  public private(set) var savingToLibrary = false
  public private(set) var savingMemory = false

  private let botId: String
  private let chatId: String
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var invalidated = false
  private var uncertain: [String: String] = [:]
  private var usable: Bool { !invalidated && isCurrent() }

  static let couldNotConnect = "Could not connect to Botroom."
  static let couldNotConfirm = "Could not confirm the save. Try again to check it."
  static let alreadyRemembered = "This reply is already saved as a memory. Edit that note in Memory instead."

  init(botId: String, chatId: String, address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool = { true }, onSignedOut: @escaping @MainActor () -> Void = {}) {
    self.botId = botId
    self.chatId = chatId
    self.address = address
    self.cookie = cookie
    self.http = http
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
  }

  public func invalidate() { invalidated = true }

  public func saveToLibrary(_ message: TranscriptMessage) async -> ReplySave {
    await saveToLibrary(message, text: message.text, name: ReplyText.libraryFileName(message.text))
  }

  public func saveToLibrary(_ message: TranscriptMessage, card: CardSource) async -> ReplySave {
    await saveToLibrary(message, text: card.document, name: card.fileName)
  }

  private func saveToLibrary(_ message: TranscriptMessage, text: String, name: String) async -> ReplySave {
    guard usable, !savingToLibrary else { return .dropped }
    savingToLibrary = true
    defer { savingToLibrary = false }
    return await save(key: "library\u{0}\(message.id)\u{0}\(text)", path: "/api/v1/chats/\(CommandClient.part(chatId))/library",
                      body: { LibraryBody(entryId: EntryId(message.entryId), text: text, name: name, operationId: $0) },
                      saved: { (try? JSONDecoder().decode(Components.Schemas.LibrarySavedEnvelope.self, from: $0))?.data.name },
                      landed: { await self.libraryFile(entryId: message.entryId, text: text) },
                      refused: { code, words in code == "library_full" ? .libraryFull(words) : .failed(words) })
  }

  public func saveMemory(_ message: TranscriptMessage, title: String, body: String) async -> ReplySave {
    guard usable, !savingMemory else { return .dropped }
    savingMemory = true
    defer { savingMemory = false }
    let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
    return await save(key: "memory\u{0}\(message.id)\u{0}\(title)\u{0}\(body)", path: "/api/v1/chats/\(CommandClient.part(chatId))/knowledge/notes",
                      body: { _ in MemoryBody(source: .init(entryId: EntryId(message.entryId)), note: .init(title: title, body: body)) },
                      saved: { (try? JSONDecoder().decode(Components.Schemas.KnowledgeNoteEnvelope.self, from: $0))?.data.title },
                      landed: { await self.memoryNote(title: title, body: body) },
                      refused: { _, words in words.contains("Existing knowledge") ? .alreadyRemembered(Self.alreadyRemembered) : .failed(words) })
  }

  private enum Landed { case found(String), absent, unread, signedOut }

  private func save(key: String, path: String, body: (String) -> some Encodable, saved: (Data) -> String?, landed: () async -> Landed,
                    refused: (String, String) -> ReplySave) async -> ReplySave {
    let retried = uncertain[key]
    if retried != nil, let known = await readBack(key, landed, absent: nil) { return known }
    let operationId = retried ?? CommandClient.newOperationId()
    guard let data = try? JSONEncoder().encode(body(operationId)) else { return .failed(Self.couldNotConnect) }
    uncertain[key] = operationId
    let answer = await send(path, body: data)
    guard usable else { return .dropped }
    if case .ok(let data) = answer.reply, let name = saved(data) {
      uncertain[key] = nil
      return .saved(name)
    }
    if case .botroomError(let status, let code, let message) = answer.reply {
      if status == 401 || code == "auth_required" { onSignedOut(); return .dropped }
      if status < 500, code != "outcome_unknown" {
        uncertain[key] = nil
        return refused(answer.reason ?? code, message)
      }
    }
    return await readBack(key, landed, absent: Self.couldNotConnect) ?? .dropped
  }

  private func readBack(_ key: String, _ landed: () async -> Landed, absent: String?) async -> ReplySave? {
    let result = await landed()
    guard usable else { return .dropped }
    switch result {
    case .found(let name):
      uncertain[key] = nil
      return .saved(name)
    case .absent: return absent.map(ReplySave.failed)
    case .unread: return .failed(Self.couldNotConfirm)
    case .signedOut:
      onSignedOut()
      return .dropped
    }
  }

  private func libraryFile(entryId: String, text: String) async -> Landed {
    let hash = SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    return await read("/api/v1/bots/\(CommandClient.part(botId))/library", as: LibraryFiles.self) { files in
      files.data.artifacts.first { $0.chatId == self.chatId && $0.inputEntryId.map { $0 == entryId } ?? true && $0.hash == hash && $0.mine == true }?.name
    }
  }

  private func memoryNote(title: String, body: String) async -> Landed {
    await read("/api/v1/chats/\(CommandClient.part(chatId))/knowledge?q=", as: Notes.self) { notes in
      notes.data.notes.first { $0.title == title && $0.body == body }?.title
    }
  }

  private func read<Value: Decodable>(_ path: String, as type: Value.Type, find: (Value) -> String?) async -> Landed {
    switch await send(path, body: nil).reply {
    case .ok(let data):
      guard let value = try? JSONDecoder().decode(Value.self, from: data) else { return .unread }
      return find(value).map(Landed.found) ?? .absent
    case .botroomError(let status, let code, _): return status == 401 || code == "auth_required" ? .signedOut : .unread
    case .authError, .notBotroom: return .unread
    }
  }

  private func send(_ path: String, body: Data?) async -> (reply: ServerReply, reason: String?) {
    var request = URLRequest(url: address.url(path))
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    if let body {
      request.httpMethod = "POST"
      request.httpBody = body
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    }
    guard let result = try? await http.send(request) else { return (.notBotroom(status: 0), nil) }
    return (ServerReply.v1(status: result.status, body: result.body), (try? JSONDecoder().decode(Refusal.self, from: result.body))?.error.reason)
  }

  private enum EntryId: Encodable {
    case number(Int), text(String)
    init(_ id: String) {
      if let number = Int(id), String(number) == id { self = .number(number) } else { self = .text(id) }
    }
    func encode(to encoder: Encoder) throws {
      var container = encoder.singleValueContainer()
      switch self {
      case .number(let id): try container.encode(id)
      case .text(let id): try container.encode(id)
      }
    }
  }
  private struct LibraryBody: Encodable { let entryId: EntryId; let text: String; let name: String; let operationId: String }
  private struct MemoryBody: Encodable {
    struct Source: Encodable { let entryId: EntryId }
    struct Note: Encodable { let title: String; let body: String; var type = "fact"; var tags: [String] = [] }
    let source: Source
    let note: Note
  }
  private struct Refusal: Decodable {
    struct Body: Decodable { let reason: String? }
    let error: Body
  }
  private struct LibraryFiles: Decodable {
    struct File: Decodable { let name: String; let chatId: String; let hash: String?; let inputEntryId: String?; let mine: Bool? }
    struct Body: Decodable { let artifacts: [File] }
    let data: Body
  }
  private struct Notes: Decodable {
    struct Note: Decodable { let title: String; let body: String }
    struct Body: Decodable { let notes: [Note] }
    let data: Body
  }
}
