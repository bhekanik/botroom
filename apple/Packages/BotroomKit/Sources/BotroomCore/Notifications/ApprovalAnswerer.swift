import BotroomContract
import Foundation

public enum ApprovalAnswer: String, Codable, Sendable {
  case allow, deny

  var settledStatus: String { self == .allow ? "approved" : "denied" }
}

public struct AnswerLedger: Sendable {
  struct Entry: Codable, Equatable { let decision: ApprovalAnswer; let operationId: String }
  private let base: URL

  public init(base: URL? = nil) {
    self.base = base ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom/accounts", directoryHint: .isDirectory)
  }

  func entry(card: String, partition: String) -> Entry? { load(partition)[card] }

  func save(_ entry: Entry, card: String, partition: String) {
    var all = load(partition)
    all[card] = entry
    write(all, partition)
  }

  func clear(card: String, partition: String) {
    var all = load(partition)
    guard all.removeValue(forKey: card) != nil else { return }
    write(all, partition)
  }

  private func load(_ partition: String) -> [String: Entry] {
    guard let data = try? Data(contentsOf: file(partition)) else { return [:] }
    return (try? JSONDecoder().decode([String: Entry].self, from: data)) ?? [:]
  }

  private func write(_ all: [String: Entry], _ partition: String) {
    try? FileManager.default.createDirectory(at: file(partition).deletingLastPathComponent(), withIntermediateDirectories: true)
    try? JSONEncoder().encode(all).write(to: file(partition), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  private func file(_ partition: String) -> URL { base.appending(path: "\(partition)/answers.json") }
}

public struct ApprovalAnswerer: Sendable {
  public enum Outcome: Equatable, Sendable {
    case settled
    case signedOut
    case failed
    case changed
    case expired
    case unknown
  }

  let client: NotificationsClient
  let cards: CardsClient
  let ledger: AnswerLedger
  let makeOperationId: @Sendable () -> String

  public init(client: NotificationsClient = NotificationsClient(), ledger: AnswerLedger = AnswerLedger(),
              makeOperationId: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }) {
    self.client = client
    self.cards = CardsClient(notifications: client)
    self.ledger = ledger
    self.makeOperationId = makeOperationId
  }

  public static let readTimeout: TimeInterval = 5

  public func answer(approvalId: String, card: String, decision: ApprovalAnswer, profile: ConnectionProfile, cookie: String) async -> Outcome {
    let partition = profile.partition
    let view: Components.Schemas.ApprovalView
    switch await client.readApproval(approvalId, at: profile.address, cookie: cookie, timeout: Self.readTimeout) {
    case .success(let read): view = read
    case .failure(.signedOut): return .signedOut
    case .failure: return .failed
    }
    if let settled = settledOutcome(view, decision) {
      ledger.clear(card: card, partition: partition)
      return settled
    }
    guard view.status == "pending" else { return .failed }

    let entry = ledger.entry(card: card, partition: partition).flatMap { $0.decision == decision ? $0 : nil }
      ?? AnswerLedger.Entry(decision: decision, operationId: makeOperationId())
    ledger.save(entry, card: card, partition: partition)
    let body = Components.Schemas.ApprovalDecision(decision: decision.rawValue, expectedRevision: Int(view.updated),
                                                   fingerprint: view.fingerprint, operationId: entry.operationId)
    var conflicted = false
    switch await client.decide(approvalId, body, at: profile.address, cookie: cookie) {
    case .success(let receipt) where receipt.status == decision.settledStatus:
      ledger.clear(card: card, partition: partition)
      return .settled
    case .failure(.signedOut):
      return .signedOut
    case .failure(.conflict):
      conflicted = true
    default:
      break
    }
    guard case .success(let after) = await client.readApproval(approvalId, at: profile.address, cookie: cookie, timeout: Self.readTimeout) else {
      return conflicted ? .changed : .unknown
    }
    let outcome = settledOutcome(after, decision) ?? (conflicted || after.updated != view.updated || after.fingerprint != view.fingerprint ? .changed : .failed)
    if outcome == .settled || after.status != "pending" { ledger.clear(card: card, partition: partition) }
    return outcome
  }

  private func settledOutcome(_ view: Components.Schemas.ApprovalView, _ decision: ApprovalAnswer) -> Outcome? {
    switch view.status {
    case "approved", "denied": view.status == decision.settledStatus ? .settled : .changed
    case "expired", "invalidated": .expired
    default: nil
    }
  }
}
