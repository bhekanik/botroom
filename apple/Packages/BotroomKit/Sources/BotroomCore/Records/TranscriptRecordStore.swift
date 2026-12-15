import BotroomContract
import Foundation
import Observation

public enum TranscriptRecord: Equatable, Identifiable, Sendable {
  case aboutYou(SavedAboutYou)
  case preference(PreferenceAuditRow)

  public var id: String {
    switch self {
    case .aboutYou(let entry): "about-you-\(entry.id)"
    case .preference(let row): "preference-\(row.id)"
    }
  }

  var created: Date? {
    switch self {
    case .aboutYou(let entry): entry.created
    case .preference(let row): row.created
    }
  }
}

struct TranscriptRecords: Equatable, Sendable {
  let saved: [SavedAboutYou]
  let audit: PreferenceAudit
  let owners: [String: String]

  init(_ workspace: [String: Any]) {
    saved = SavedAboutYou.decode(workspace["aboutYou"])
    audit = PreferenceAudit(workspace)
    owners = JSON.objects(workspace["chats"]).reduce(into: [:]) { found, chat in
      if let id = JSON.string(chat["id"]), let bot = JSON.string(chat["botId"]) { found[id] = bot }
    }
  }
}

@MainActor @Observable
public final class TranscriptRecordStore {
  public private(set) var busy: String?
  public private(set) var problems: [String: String] = [:]
  public private(set) var uncertain: Set<String> = []
  public var audit: PreferenceAudit { records?.audit ?? PreferenceAudit(rows: []) }
  public var held: Bool { isHeld() }

  private var records: TranscriptRecords?
  private var botId: String? { records?.owners[chatId] }
  private let chatId: String
  private let http: any HTTPClient
  private let address: BotroomAddress
  private let cookie: String
  private let isCurrent: @MainActor () -> Bool
  private let isHeld: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  @ObservationIgnored var refresh: @MainActor () async -> Bool = { false }

  static let unknown = "Couldn’t tell whether that went through."
  static let failed = "That didn’t go through. Nothing changed. Try again."

  init(chatId: String, http: any HTTPClient, address: BotroomAddress, cookie: String, isCurrent: @escaping @MainActor () -> Bool,
       isHeld: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.chatId = chatId
    self.http = http
    self.address = address
    self.cookie = cookie
    self.isCurrent = isCurrent
    self.isHeld = isHeld
    self.onSignedOut = onSignedOut
  }

  func apply(_ next: TranscriptRecords) {
    if records != next { records = next }
  }

  public func record(_ id: String) -> TranscriptRecord? {
    if let entry = records?.saved.first(where: { "about-you-\($0.id)" == id }) { return .aboutYou(entry) }
    return records?.audit.rows.first { "preference-\($0.id)" == id }.map(TranscriptRecord.preference)
  }

  public func slots(calls: [PreferenceCall], notBefore: Date?) -> [CardSlot] {
    guard let records else { return [] }
    let shown = records.audit.shown(chatId: chatId, calls: calls).map(TranscriptRecord.preference) + records.saved.map(TranscriptRecord.aboutYou)
    return shown.compactMap { record in
      if let notBefore, let created = record.created, created < notBefore { return nil }
      return CardSlot(id: record.id, at: record.created)
    }
  }

  public func canAct(on record: TranscriptRecord) -> Bool {
    guard busy == nil, !isHeld() else { return false }
    switch record {
    case .aboutYou(let entry): return !entry.forgotten
    case .preference(let row): return botId != nil && !audit.isSuperseded(row)
    }
  }

  public func act(on record: TranscriptRecord) async {
    guard isCurrent(), canAct(on: record), !uncertain.contains(record.id), let sent = request(for: record) else { return }
    busy = record.id
    problems[record.id] = nil
    let reply = await sent.changeReply(http, address: address, cookie: cookie, unreadable: Self.unknown) { _ in true }
    guard isCurrent() else { busy = nil; return }
    switch reply {
    case .value: _ = await refresh()
    case .signedOut:
      busy = nil
      onSignedOut()
      return
    case .refused(let words):
      _ = await refresh()
      problems[record.id] = words
    case .lost: await readBack(record)
    }
    busy = nil
  }

  public func checkAgain(_ record: TranscriptRecord) async {
    guard isCurrent(), busy == nil else { return }
    busy = record.id
    defer { busy = nil }
    guard await refresh() else { return }
    uncertain.remove(record.id)
    problems[record.id] = nil
  }

  private func readBack(_ record: TranscriptRecord) async {
    guard await refresh() else {
      guard isCurrent() else { return }
      uncertain.insert(record.id)
      problems[record.id] = Self.unknown
      return
    }
    problems[record.id] = landed(record) ? nil : Self.failed
  }

  private struct Undo: Encodable { let botId: String; let chatId: String; let id: Int; let expectedRevision: Int }

  private func request(for record: TranscriptRecord) -> PreferenceRequest? {
    var request: PreferenceRequest?
    switch record {
    case .aboutYou(let entry):
      request = .json("/api/v1/about-you/entries/\(PreferenceRequest.part(entry.id))/\(entry.removed ? "restore" : "remove")",
                      Components.Schemas.AboutYouRevision(expectedRevision: entry.revision))
    case .preference(let row):
      guard let botId else { return nil }
      request = .json("/api/v1/preferences/undo", Undo(botId: botId, chatId: chatId, id: row.id, expectedRevision: row.id))
    }
    request?.timeout = 20
    return request
  }

  private func landed(_ record: TranscriptRecord) -> Bool {
    switch record {
    case .aboutYou(let entry): records?.saved.first { $0.id == entry.id }.map { $0.removed != entry.removed || $0.forgotten } ?? true
    case .preference(let row): audit.wasUndone(row)
    }
  }
}
