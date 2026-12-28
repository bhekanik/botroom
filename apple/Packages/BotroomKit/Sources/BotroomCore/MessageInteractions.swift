import BotroomContract
import Foundation
import Observation

public struct MessageReaction: Hashable, Sendable {
  public let emoji: String
  public let count: Int
  public let mine: Bool
}

public struct MessageReactionState: Equatable, Sendable {
  public let revision: Int
  public let reactions: [MessageReaction]

  public init(revision: Int, reactions: [MessageReaction]) {
    self.revision = revision
    self.reactions = reactions
  }

  public func applying(emoji: String?) -> MessageReactionState {
    var next: [MessageReaction] = []
    var matched = false
    for item in reactions {
      if item.mine {
        if item.emoji == emoji {
          next.append(item)
          matched = true
        } else if item.count > 1 {
          next.append(MessageReaction(emoji: item.emoji, count: item.count - 1, mine: false))
        }
      } else if item.emoji == emoji {
        next.append(MessageReaction(emoji: item.emoji, count: item.count + 1, mine: true))
        matched = true
      } else {
        next.append(item)
      }
    }
    if let emoji, !matched {
      next.append(MessageReaction(emoji: emoji, count: 1, mine: true))
    }
    return MessageReactionState(revision: revision, reactions: next)
  }
}

@MainActor @Observable
public final class MessageInteractionStore {
  public enum Scope: String, Sendable { case chat, group }
  public private(set) var messages: [MessageReference: MessageReactionState] = [:]
  public private(set) var busy = false
  public private(set) var loading = false
  public private(set) var readFailed = false
  public private(set) var error: String?
  public private(set) var pending: PendingOperation?
  public let chatId: String
  private let scope: Scope
  private var kind: PendingOperation.Kind { scope == .group ? .groupMessageReaction : .messageReaction }
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let ledger: CommandLedger
  private let retryDelays: [Duration]
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var generation = 0
  private var invalidated = false
  private var lastTargets: [MessageReference] = []
  private var optimisticRollback: (target: MessageReference, previous: MessageReactionState)?
  private var activeWriteTarget: MessageReference?

  public init(chatId: String, address: BotroomAddress, cookie: String, partition: String,
              http: any HTTPClient = URLSessionHTTPClient(), storageBase: URL? = nil, scope: Scope = .chat,
              retryDelays: [Duration] = [.seconds(1), .seconds(3)],
              isCurrent: @escaping @MainActor () -> Bool = { true }, onSignedOut: @escaping @MainActor () -> Void = {}) {
    self.chatId = chatId
    self.scope = scope
    self.address = address
    self.cookie = cookie
    self.http = http
    self.ledger = CommandLedger(partition: partition, base: storageBase)
    self.retryDelays = retryDelays
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    pending = ledger.load().first { $0.kind == (scope == .group ? .groupMessageReaction : .messageReaction) && $0.target == chatId && $0.state != .settled }
    if pending != nil { error = "Your last reaction is not confirmed. Try again to check the same choice." }
  }

  public func invalidate() {
    invalidated = true
    generation &+= 1
    loading = false
    readFailed = false
    lastTargets = []
    optimisticRollback = nil
    activeWriteTarget = nil
    messages = [:]
  }

  public func reload() async {
    guard !lastTargets.isEmpty else { return }
    await read(lastTargets)
  }

  public func read(_ targets: [MessageReference]) async {
    guard !invalidated, isCurrent() else { return }
    lastTargets = targets
    generation &+= 1
    let revision = generation
    let unique = Array(Set(targets))
    if unique.isEmpty {
      messages = [:]
      readFailed = false
      loading = false
      return
    }
    loading = true
    defer { if revision == generation { loading = false } }
    for attempt in 0...retryDelays.count {
      if attempt > 0 {
        try? await Task.sleep(for: retryDelays[attempt - 1])
        guard revision == generation, !invalidated, isCurrent(), !Task.isCancelled else { return }
      }
      var fresh: [MessageReference: MessageReactionState] = [:]
      var shouldRetry = false
      for offset in stride(from: 0, to: unique.count, by: 100) {
        let batch = Array(unique[offset..<min(offset + 100, unique.count)])
        let input = Components.Schemas.MessageInteractionsRead(targets: batch.map { .init(entryId: $0.entryId, messageIndex: $0.messageIndex) })
        guard let body = try? JSONEncoder().encode(input) else { return }
        let result = await request("message-interactions/read", body: body)
        guard revision == generation, !invalidated, isCurrent(), !Task.isCancelled else { return }
        guard case .ok(let data) = result else {
          if case .botroomError(let status, _, _) = result, status == 401 {
            onSignedOut()
            readFailed = true
            return
          }
          if Self.isTransient(result), attempt < retryDelays.count {
            shouldRetry = true
            break
          }
          readFailed = true
          return
        }
        guard let envelope = try? JSONDecoder().decode(Components.Schemas.MessageInteractionsEnvelope.self, from: data) else {
          readFailed = true
          return
        }
        var requested = Set(batch)
        for message in envelope.data.messages {
          let target = MessageReference(entryId: message.target.entryId, messageIndex: message.target.messageIndex)
          guard requested.remove(target) != nil, message.revision >= 0,
                message.reactions.allSatisfy({ $0.count > 0 }) else { readFailed = true; return }
          fresh[target] = MessageReactionState(revision: message.revision, reactions: message.reactions.map { .init(emoji: $0.emoji, count: $0.count, mine: $0.mine) })
        }
        guard requested.isEmpty else { readFailed = true; return }
      }
      if shouldRetry { continue }
      guard revision == generation else { return }
      if let active = activeWriteTarget, let held = messages[active] {
        fresh[active] = held
      }
      messages = fresh
      readFailed = false
      return
    }
  }

  private static func isTransient(_ result: ServerReply) -> Bool {
    switch result {
    case .notBotroom(let status):
      return status == 0 || status == 408 || status == 429 || status >= 500
    case .botroomError(let status, _, _):
      return status == 408 || status == 429 || status >= 500
    case .ok, .authError:
      return false
    }
  }

  public func choose(_ emoji: String?, for target: MessageReference, onApplied: () -> Void = {}) async {
    guard !invalidated, isCurrent(), !busy, pending == nil, let message = messages[target] else { return }
    let id = CommandClient.newOperationId()
    let input: [String: Any] = ["operationId": id, "target": ["entryId": target.entryId, "messageIndex": target.messageIndex],
                                "expectedRevision": message.revision, "emoji": emoji as Any? ?? NSNull()]
    guard let body = try? JSONSerialization.data(withJSONObject: input) else { return }
    let entry = PendingOperation(id: id, kind: kind, target: chatId, body: body)
    do { try ledger.upsert(entry) } catch { self.error = "Could not save your reaction. Try again."; return }
    pending = entry
    optimisticRollback = (target, message)
    messages[target] = message.applying(emoji: emoji)
    activeWriteTarget = target
    onApplied()
    defer { activeWriteTarget = nil }
    await retry()
  }

  public func retry() async {
    guard !invalidated, isCurrent(), !busy, var entry = pending else { return }
    busy = true
    error = nil
    defer { busy = false }
    guard entry.advance(.posted) else { return }
    do { try ledger.upsert(entry) } catch {
      restoreOptimistic()
      self.error = "Could not save your reaction. Try again."
      return
    }
    generation &+= 1
    let result = await request("reactions", body: entry.body)
    guard !invalidated, isCurrent() else { return }
    generation &+= 1
    switch ReactionOutcome.classify(result, for: entry) {
    case .confirmed(let target, let state):
      optimisticRollback = nil
      messages[target] = state
      finish(&entry)
    case .signedOut:
      restoreOptimistic()
      onSignedOut()
    case .uncertain:
      restoreOptimistic()
      uncertain(&entry)
    case .rejected(let message):
      restoreOptimistic()
      finish(&entry)
      error = message
      await read(Array(messages.keys))
    }
  }

  private func restoreOptimistic() {
    guard let rollback = optimisticRollback else { return }
    optimisticRollback = nil
    messages[rollback.target] = rollback.previous
  }

  public func dismissError() {
    guard pending == nil else { return }
    error = nil
  }

  public func discardPending() async {
    guard !invalidated, isCurrent(), !busy, var entry = pending else { return }
    busy = true
    defer { busy = false }
    entry.advance(.closed)
    do {
      try ledger.upsert(entry)
    } catch {
      self.error = "Could not discard the pending reaction. Try again."
      return
    }
    pending = nil
    error = nil
    await read(Array(messages.keys))
  }

  private func uncertain(_ entry: inout PendingOperation) {
    entry.advance(.answerLost)
    try? ledger.upsert(entry)
    pending = entry
    error = "Could not confirm your reaction. Try again to check the same choice."
  }

  private func finish(_ entry: inout PendingOperation) {
    entry.advance(.closed)
    do { try ledger.upsert(entry); pending = nil }
    catch { pending = entry; self.error = "Your reaction was saved. Try again to confirm recovery." }
  }

  private func request(_ suffix: String, body: Data) async -> ServerReply {
    var request = URLRequest(url: address.url("/api/v1/\(scope == .group ? "groups" : "chats")/\(CommandClient.part(chatId))/\(suffix)"))
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue(address.originHeader, forHTTPHeaderField: "Origin")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    guard let result = try? await http.send(request) else { return .notBotroom(status: 0) }
    return ServerReply.v1(status: result.status, body: result.body)
  }
}
