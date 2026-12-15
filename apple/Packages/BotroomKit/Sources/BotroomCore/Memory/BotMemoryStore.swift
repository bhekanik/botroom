import Foundation
import Observation

@MainActor @Observable
public final class BotMemoryStore {
  public enum Found: Equatable, Sendable { case none, searching, notes([MemoryNote]), failed(String) }
  public enum Work: Equatable, Sendable { case saving, forgetting, sharing, restoring, rebuilding, exporting }

  public let botId: String
  public private(set) var query = ""
  public private(set) var found: Found = .none
  public private(set) var work: Work?
  public private(set) var notice: String?
  public private(set) var problem: String?
  public private(set) var changes = 0
  public var value: MemorySnapshot? { readback.value }
  public var fresh: Bool { readback.fresh }
  public var busy: Bool { readback.busy }
  public var canChange: Bool { readback.canChange && work == nil }
  public var readError: String? { readback.error }

  nonisolated static let unreadable = "Couldn’t load these notes. Try again."
  static let unconfirmedNote = "Couldn’t confirm the note. Reload notes before trying again."
  static let unconfirmedRetired = "Couldn’t confirm the retired note. Reload notes before trying again."
  static let unconfirmedShare = "Couldn’t confirm the sharing review. Reload the chat before trying again."
  static let unconfirmedIndex = "Couldn’t confirm the notes index. Reload notes before trying again."
  static let unreadableExport = "Couldn’t prepare your notes download. Try again."
  static let chatChanged = "The chat changed. Return to the original chat to save this draft."
  static let searchLimit = 500

  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let chatId: @MainActor (String) -> String?
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let readback: PreferenceReadback<MemorySnapshot>
  private var shareRequests: [String: String] = [:]
  private var generation = 0
  private var searches = 0
  private var watchers = 0

  init(botId: String, address: BotroomAddress, cookie: String, http: any HTTPClient, chatId: @escaping @MainActor (String) -> String?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.address = address; self.cookie = cookie; self.http = http; self.chatId = chatId
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    readback = PreferenceReadback(unconfirmed: Self.unconfirmedNote, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      guard let chat = await chatId(botId) else { return .value(.empty) }
      return await PreferenceRequest(path: "/api/v1/workspace?transcript=none&chat=\(CommandClient.part(chat))")
        .reply(http, address: address, cookie: cookie, unreadable: Self.unreadable) { MemorySnapshot.decode($0, chatId: chat) }
    }
  }

  func suspend() {
    readback.suspend(); generation &+= 1; searches &+= 1
    work = nil; notice = nil; problem = nil; query = ""; found = .none
  }

  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate(); await searchAgain() } }

  public func refresh() async { problem = nil; await readback.refresh() }
  public func dismissNotice() { notice = nil }
  public func say(_ words: String) { notice = words }

  public func watch() async {
    if watchers == 0 { notice = nil; problem = nil; query = ""; found = .none }
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func search(_ words: String) async {
    let words = ReplyText.prefix(words.trimmingCharacters(in: .whitespacesAndNewlines), Self.searchLimit)
    query = words
    searches &+= 1
    let mine = searches
    guard !words.isEmpty, let chat = value?.chatId else { found = .none; return }
    if case .notes = found {} else { found = .searching }
    let reply = await notes(chat, matching: words)
    guard mine == searches, isCurrent() else { return }
    switch reply {
    case .value(let notes): found = .notes(notes)
    case .signedOut: onSignedOut()
    case .failed(let message): found = .failed(message)
    }
  }

  private func searchAgain() async { if !query.isEmpty { await search(query) } }

  @discardableResult public func save(_ draft: MemoryDraft, editing note: MemoryNote?, openedIn chat: String) async -> ChangeOutcome {
    let known = Set((value?.notes ?? []).map(\.id))
    return await change(.saving, in: chat, path: "notes", body: draft.request(note), unconfirmed: Self.unconfirmedNote, decode: MemoryNoteWire.decode) { [self] in
      if let note {
        switch await read(chat, note.id) {
        case .value(let now): return now.revision > note.revision && draft.matches(now)
        case .signedOut, .refused: return false
        case .lost: return nil
        }
      }
      switch await notes(chat, matching: draft.title) {
      case .value(let found): return found.contains { !known.contains($0.id) && draft.matches($0) }
      case .signedOut, .failed: return nil
      }
    }.0
  }

  @discardableResult public func forget(_ note: MemoryNote, replacement: String? = nil, openedIn chat: String) async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let expectedRevision: Int; let replacement: String? }
    return await change(.forgetting, in: chat, path: "notes/\(CommandClient.part(note.id))/forget", body: Body(expectedRevision: note.revision, replacement: replacement),
                        unconfirmed: Self.unconfirmedRetired, decode: Self.retired) { [self] in
      switch await read(chat, note.id) {
      case .value, .signedOut: false
      case .refused(let message): message.localizedCaseInsensitiveContains("not found") ? true : nil
      case .lost: nil
      }
    }.0
  }

  @discardableResult public func share(_ note: MemoryNote, openedIn chat: String) async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let expectedRevision: Int; let requestId: String }
    let key = "\(note.id)@\(note.revision)"
    let requestId = shareRequests[key] ?? CommandClient.newOperationId()
    shareRequests[key] = requestId
    let outcome = await change(.sharing, in: chat, path: "notes/\(CommandClient.part(note.id))/share", body: Body(expectedRevision: note.revision, requestId: requestId),
                               unconfirmed: Self.unconfirmedShare, decode: Self.accepted) { [self] in
      switch await PreferenceRequest(path: "/api/v1/workspace?transcript=none&chat=\(CommandClient.part(chat))")
        .reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: { MemorySnapshot.decode($0, chatId: chat) }) {
      case .value(let now): now.reviews.contains(.init(noteId: note.id, revision: note.revision))
      case .signedOut, .failed: nil
      }
    }.0
    switch outcome {
    case .done:
      shareRequests[key] = nil
      notice = "Sharing review is in this chat. Nothing is shared until you approve it."
    case .refused(let message): problem = message
    case .dropped: break
    }
    return outcome
  }

  @discardableResult public func restore(_ text: String, openedIn chat: String) async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let bundle: WireValue }
    guard let bundle = try? JSONDecoder().decode(WireValue.self, from: Data(text.utf8)) else { return .refused("That isn’t valid export JSON.") }
    let wanted = (try? JSONDecoder().decode(MemoryExport.Bundle.self, from: Data(text.utf8)))?.notes
    let (outcome, receipt) = await change(.restoring, in: chat, path: "restore", body: Body(bundle: bundle), unconfirmed: Self.unconfirmedIndex, decode: Self.restored) { [self] in
      guard let wanted else { return false }
      guard case .value(let now) = await exported(chat) else { return nil }
      return Set(wanted).isSubset(of: now.notes)
    }
    if outcome == .done {
      notice = switch receipt?.indexed {
      case 0: "All notes in that file are already here"
      case 1: "1 note restored"
      case let count?: "\(count) notes restored"
      case nil: "Notes restored"
      }
    }
    return outcome
  }

  @discardableResult public func rebuild(openedIn chat: String) async -> ChangeOutcome {
    let outcome = await change(.rebuilding, in: chat, path: "rebuild", body: [String: String](), unconfirmed: Self.unconfirmedIndex, decode: Self.accepted) { nil }.0
    switch outcome {
    case .done: notice = "Index rebuilt"
    case .refused(let message): problem = message
    case .dropped: break
    }
    return outcome
  }

  public func export(from chat: String) async -> Data? {
    guard isCurrent(), work == nil else { return nil }
    let started = generation
    work = .exporting; problem = nil; notice = nil
    defer { if started == generation { work = nil } }
    let reply = await exported(chat)
    guard started == generation, isCurrent() else { return nil }
    switch reply {
    case .value(let bundle):
      let encoder = JSONEncoder()
      encoder.outputFormatting = [.withoutEscapingSlashes]
      return try? encoder.encode(bundle)
    case .signedOut: onSignedOut()
    case .failed(let message): problem = message
    }
    return nil
  }

  private func change<Receipt: Sendable>(_ kind: Work, in chat: String, path: String, body: some Encodable & Sendable, unconfirmed: String,
                                         decode: @escaping @Sendable (Data) -> Receipt?, landed: () async -> Bool?) async -> (ChangeOutcome, Receipt?) {
    guard work == nil else { return (.dropped, nil) }
    let started = generation
    work = kind; notice = nil; problem = nil
    defer { if started == generation { work = nil } }
    if !readback.fresh, !readback.busy { await readback.refresh() }
    await readback.settle()
    guard readback.canChange else { return (.refused(readback.error ?? PreferenceRequest.unreachable), nil) }
    guard value?.chatId == chat, chatId(botId) == chat else { return (.refused(Self.chatChanged), nil) }
    guard let request = PreferenceRequest.json("\(Self.path(chat))/\(path)", body) else { return (.dropped, nil) }
    let result = await readback.change(unconfirmed: unconfirmed, send: {
      await request.changeReply(http, address: address, cookie: cookie, unreadable: unconfirmed, decode: decode)
    }, landed: landed)
    guard started == generation else { return (.dropped, nil) }
    if result.0 == .done { searches &+= 1; query = ""; found = .none; changes &+= 1 } else { Task { await searchAgain() } }
    return result
  }

  private func notes(_ chat: String, matching words: String) async -> PreferenceReply<[MemoryNote]> {
    var query = URLComponents()
    query.queryItems = [URLQueryItem(name: "q", value: ReplyText.prefix(words, Self.searchLimit))]
    let encoded = (query.percentEncodedQuery ?? "q=").replacingOccurrences(of: "+", with: "%2B")
    return await PreferenceRequest(path: "\(Self.path(chat))?\(encoded)")
      .reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: MemoryNotesWire.decode)
  }

  private func read(_ chat: String, _ noteId: String) async -> ChangeReply<MemoryNote> {
    await PreferenceRequest(path: "\(Self.path(chat))/notes/\(CommandClient.part(noteId))")
      .changeReply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: MemoryNoteWire.decode)
  }

  private func exported(_ chat: String) async -> PreferenceReply<MemoryExport.Bundle> {
    await PreferenceRequest(path: "\(Self.path(chat))/export")
      .reply(http, address: address, cookie: cookie, unreadable: Self.unreadableExport, decode: MemoryExport.decode)
  }

  private static func path(_ chat: String) -> String { "/api/v1/chats/\(CommandClient.part(chat))/knowledge" }
  private struct RestoreReceipt: Sendable { let indexed: Int? }
  private nonisolated static func restored(_ body: Data) -> RestoreReceipt? {
    guard let data = PanelAccess.data(body) else { return RestoreReceipt(indexed: nil) }
    return RestoreReceipt(indexed: JSON.count(data["indexed"]))
  }
  private nonisolated static func accepted(_ body: Data) -> Bool? { true }
  private nonisolated static func retired(_ body: Data) -> Bool? {
    struct Wire: Decodable { struct Body: Decodable { let status: String }; let data: Body }
    return (try? JSONDecoder().decode(Wire.self, from: body)).flatMap { ["forgotten", "superseded"].contains($0.data.status) ? true : nil }
  }
}
