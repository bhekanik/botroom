import Foundation
import Observation

public struct ProfileNotice: Equatable, Sendable {
  public let words: String
  public let canUndo: Bool
}

public struct ProfileProblem: Equatable, Sendable {
  public let target: BotProfileTarget
  public let message: String
}

public enum ProfileOutcome: Equatable, Sendable {
  case done, unchanged, dropped
  case refused(String)
}

@MainActor @Observable
public final class BotProfileStore {
  public let botId: String
  public private(set) var pending: BotProfileChange?
  public private(set) var notice: ProfileNotice?
  public private(set) var problem: ProfileProblem?
  public private(set) var renamed: RenamedMentions?
  public private(set) var clearing = false
  public private(set) var deleting = false
  public private(set) var loadingMentions = false
  public var value: BotProfileSnapshot? { readback.value }
  public var bot: BotProfile? { value?.bot }
  public var busy: Bool { readback.busy }
  public var fresh: Bool { readback.fresh }
  public var canChange: Bool { readback.canChange && !clearing && !deleting }
  public var readError: String? { readback.error }

  static let stale = "Preference revision changed. Inspect again before saving."
  nonisolated static let unreadable = "Could not read Botroom's response. Check again."
  private enum Undoable { case change(BotProfileUndo), mentions([MentionsApplied.Item]) }
  private let readback: PreferenceReadback<BotProfileSnapshot>
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private let links: BotProfileLinks
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private var undoable: Undoable?
  private var watchers = 0
  private var generation = 0

  init(botId: String, address: BotroomAddress, cookie: String, http: any HTTPClient, links: BotProfileLinks,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.address = address; self.cookie = cookie; self.http = http; self.links = links
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    readback = PreferenceReadback(unconfirmed: "Could not confirm your change. Check again before changing this bot.",
                                  isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await Self.read(botId: botId, chatId: await links.chatId(botId), address: address, cookie: cookie, http: http)
    }
  }

  func suspend() {
    readback.suspend(); generation &+= 1
    pending = nil; notice = nil; undoable = nil; renamed = nil; clearing = false; deleting = false
  }

  func activate() { readback.activate() }

  func invalidate() async {
    if watchers > 0 { await readback.invalidate() }
  }

  public func refresh() async {
    problem = nil
    await readback.refresh()
  }

  public func watch() async {
    if watchers == 0 { forget() }
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func problem(for target: BotProfileTarget) -> String? { problem?.target == target ? problem?.message : nil }
  public func clearProblem(_ target: BotProfileTarget) { if problem?.target == target { problem = nil } }
  public func dismissMentions() { renamed = nil }
  public func dismissNotice() { notice = nil; undoable = nil }

  private func forget() {
    problem = nil; notice = nil; undoable = nil; renamed = nil
  }

  @discardableResult public func save(_ change: BotProfileChange, opened: BotProfileSnapshot) async -> ProfileOutcome {
    await settle()
    guard pending == nil, let start = opened.bot else { return .dropped }
    if let bot, change.matches(bot), fresh { return .unchanged }
    var revision = change.key.flatMap(opened.revision(of:))
    if change.needsRevision, revision == nil {
      guard canChange, await links.openChat(botId) != nil else { return refuse(change.target, readError ?? "Could not open this chat. Try again.") }
      await readback.refresh()
      guard fresh, let now = bot else { return refuse(change.target, readError ?? Self.unreadable) }
      guard change.sameStart(start, now), let key = change.key, let read = value?.revision(of: key) else { return refuse(change.target, Self.stale) }
      revision = read
    }
    guard canChange, let before = bot else { return refuse(change.target, readError ?? PreferenceRequest.unreachable) }
    guard let request = change.request(botId: botId, chatId: links.chatId(botId), revision: revision) else { return .dropped }
    let started = generation
    pending = change; dismissNotice(); problem = nil
    if case .rename = change { renamed = nil }
    defer { if started == generation { pending = nil } }
    let outcome = await readback.save {
      await request.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: BotProfileReceipt.decode)
    } adopt: { _ in nil } landed: { $0.bot.map(change.matches) ?? false }
    switch outcome {
    case .saved(let receipt):
      let undo = change.undo(receipt, from: before)
      undoable = undo.map(Undoable.change)
      notice = ProfileNotice(words: change.words(before), canUndo: undo != nil)
      if let former = receipt.formerName, let mentions = receipt.mentions { keep(RenamedMentions(formerName: former, mentions: mentions)) }
    case .readBack:
      notice = ProfileNotice(words: change.words(before), canUndo: false)
      if case .rename = change { await findMentions(of: before.name, started: started) }
    case .refused(let message): return refuse(change.target, message)
    case .unconfirmed: return refuse(change.target, readback.error ?? Self.unreadable)
    case .dropped: return .dropped
    }
    guard started == generation else { return .dropped }
    Task { await links.changed() }
    return .done
  }

  @discardableResult public func share(_ changes: [(person: WorkspacePerson, shared: Bool)]) async -> ProfileOutcome {
    for (person, shared) in changes {
      guard let value else { return .dropped }
      switch await save(.share(person: person.id, name: person.name, shared: shared), opened: value) {
      case .done, .unchanged: continue
      case let other: return other
      }
    }
    return .done
  }

  @discardableResult public func undoLast() async -> Bool {
    await settle()
    guard canChange, pending == nil, let undoable else { return false }
    switch undoable {
    case .change(let undo): return await undoChange(undo)
    case .mentions(let items): return await undoMentions(items)
    }
  }

  private func undoChange(_ undo: BotProfileUndo) async -> Bool {
    guard let request = undo.request(botId: botId, chatId: links.chatId(botId)) else { return false }
    let started = generation
    dismissNotice(); problem = nil; renamed = nil
    let outcome = await readback.save {
      await request.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable) { _ in true }
    } adopt: { _ in nil } landed: { $0.bot.map(undo.matches) ?? false }
    guard started == generation else { return false }
    switch outcome {
    case .saved, .readBack:
      Task { await links.changed() }
      return true
    case .refused(let message):
      let newer = value?.revision(of: undo.key).map { $0 != undo.revision } ?? false
      problem = ProfileProblem(target: undo.target, message: newer ? "Undo skipped: something changed it again since."
        : message == PreferenceRequest.unreachable ? "Undo didn’t go through. Check your connection and try again." : message)
    case .unconfirmed: problem = ProfileProblem(target: undo.target, message: readback.error ?? Self.unreadable)
    case .dropped: break
    }
    return false
  }

  public func reloadMentions() async {
    guard let former = renamed?.formerName, !loadingMentions else { return }
    let started = generation
    loadingMentions = true
    defer { loadingMentions = false }
    let reply = await mentions(of: former)
    guard started == generation, isCurrent(), renamed?.formerName == former else { return }
    switch reply {
    case .value(let read): renamed = RenamedMentions(formerName: former, mentions: read.mentions); clearProblem(.mentions)
    case .signedOut: onSignedOut()
    case .failed: problem = ProfileProblem(target: .mentions, message: "Couldn’t reload the mentions. The list below is from when you renamed.")
    }
  }

  @discardableResult public func applyMentions(_ chosen: [BotMention]) async -> ProfileOutcome {
    await settle()
    guard canChange, pending == nil, !loadingMentions, let former = renamed?.formerName, !chosen.isEmpty,
          let request = PreferenceRequest.json("\(BotPaths.bot(botId))/mentions/apply", MentionsApplyBody(
            formerName: former, items: chosen.map { .init(kind: $0.kind, id: $0.itemId, before: $0.before) })) else { return .dropped }
    let started = generation
    loadingMentions = true; dismissNotice(); problem = nil
    defer { loadingMentions = false }
    let words = chosen.count == 1 ? "Updated 1 mention" : "Updated \(chosen.count) mentions"
    let reply = await request.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: MentionsApplied.decode)
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let result):
      undoable = .mentions(result.applied)
      notice = ProfileNotice(words: result.applied.count == 1 ? "Updated 1 mention" : "Updated \(result.applied.count) mentions", canUndo: !result.applied.isEmpty)
      keep(RenamedMentions(formerName: former, mentions: result.mentions))
    case .signedOut: onSignedOut(); return .dropped
    case .failed(let message):
      let read = await mentions(of: former)
      guard started == generation, isCurrent() else { return .dropped }
      switch read {
      case .signedOut: onSignedOut(); return .dropped
      case .failed: return refuse(.mentions, "Could not confirm your change. Check again before changing this bot.")
      case .value(let now):
        let before = Set(chosen.map { "\($0.id)\u{0}\($0.before)" })
        renamed = RenamedMentions(formerName: former, mentions: now.mentions)
        if now.mentions.contains(where: { before.contains("\($0.id)\u{0}\($0.before)") }) { return refuse(.mentions, message) }
        notice = ProfileNotice(words: words, canUndo: false)
        keep(RenamedMentions(formerName: former, mentions: now.mentions))
      }
    }
    Task { await links.changed() }
    return .done
  }

  private func undoMentions(_ items: [MentionsApplied.Item]) async -> Bool {
    let started = generation
    loadingMentions = true; dismissNotice()
    defer { loadingMentions = false }
    for item in items.reversed() {
      guard let request = PreferenceRequest.json("/api/v1/preferences/undo", MentionUndoBody(botId: item.botId, id: item.auditId, expectedRevision: item.revision)) else { return false }
      let reply = await request.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable) { _ in true }
      guard started == generation, isCurrent() else { return false }
      switch reply {
      case .value: continue
      case .signedOut: onSignedOut(); return false
      case .failed:
        notice = ProfileNotice(words: "Something changed since; some mentions weren’t undone", canUndo: false)
        Task { await links.changed() }
        return false
      }
    }
    Task { await links.changed() }
    return true
  }

  private func findMentions(of former: String, started: Int) async {
    guard case .value(let read) = await mentions(of: former), started == generation, isCurrent() else { return }
    keep(RenamedMentions(formerName: former, mentions: read.mentions))
  }

  private func mentions(of former: String) async -> PreferenceReply<MentionsRead> {
    var query = URLComponents()
    query.queryItems = [URLQueryItem(name: "name", value: former)]
    let encoded = (query.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
    return await PreferenceRequest(path: "\(BotPaths.bot(botId))/mentions?\(encoded)")
      .reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: MentionsRead.decode)
  }

  private func keep(_ found: RenamedMentions) { renamed = found.editable > 0 ? found : nil }

  @discardableResult public func delete(confirming name: String) async -> ProfileOutcome {
    await settle()
    guard canChange, var request = PreferenceRequest.json("\(BotPaths.bot(botId))/delete", ["confirmName": name]) else {
      return refuse(.delete, readError ?? PreferenceRequest.unreachable)
    }
    request.timeout = Self.slow
    let started = generation
    deleting = true; problem = nil
    defer { if started == generation { deleting = false } }
    let outcome = await readback.save {
      await request.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable) { _ in true }
    } adopt: { [value] _ in value?.without() } landed: { $0.bot == nil }
    switch outcome {
    case .saved, .readBack:
      Task { await links.changed() }
      return .done
    case .refused(let message): return refuse(.delete, message)
    case .unconfirmed: return refuse(.delete, readback.error ?? Self.unreadable)
    case .dropped: return .dropped
    }
  }

  @discardableResult public func clearConversation(operationId: String) async -> ProfileOutcome {
    await settle()
    guard canChange, var request = PreferenceRequest.json("\(BotPaths.bot(botId))/conversation/clear", ["operationId": operationId]) else {
      return refuse(.clear, readError ?? PreferenceRequest.unreachable)
    }
    request.timeout = Self.slow
    let started = generation
    let chatId = links.chatId(botId)
    clearing = true; problem = nil
    defer { if started == generation { clearing = false } }
    let reply = await request.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable) { _ in true }
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value: break
    case .signedOut: onSignedOut(); return .dropped
    case .failed(let message):
      guard let chatId else { return refuse(.clear, message) }
      let empty = await links.transcriptIsEmpty(chatId)
      guard started == generation, isCurrent() else { return .dropped }
      guard let empty else { return refuse(.clear, "Could not confirm your change. Check again before changing this bot.") }
      guard empty else { return refuse(.clear, message) }
    }
    if let chatId { links.cleared(chatId) }
    Task { await links.changed() }
    return .done
  }

  public func downloadCopy() async -> BotCopyResult {
    let result = await BotCopyClient(http: http).read(address, cookie: cookie, botId: botId)
    guard isCurrent() else { return .failed(PreferenceRequest.unreachable) }
    if result == .signedOut { onSignedOut() }
    return result
  }

  private static let slow: TimeInterval = 120

  private func refuse(_ target: BotProfileTarget, _ message: String) -> ProfileOutcome {
    problem = ProfileProblem(target: target, message: message)
    return .refused(message)
  }

  private func settle() async {
    let deadline = ContinuousClock.now + .seconds(3)
    while readback.busy, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(20)) }
  }

  private nonisolated static func read(botId: String, chatId: String?, address: BotroomAddress, cookie: String,
                                       http: any HTTPClient) async -> PreferenceReply<BotProfileSnapshot> {
    func get(_ chatId: String?) async -> PreferenceReply<BotProfileSnapshot> {
      let chat = chatId.map { "&chat=\(CommandClient.part($0))" } ?? ""
      return await PreferenceRequest(path: "/api/v1/workspace?transcript=none\(chat)")
        .reply(http, address: address, cookie: cookie, unreadable: "Could not read this bot. Check again.") {
          BotProfileSnapshot.decode($0, botId: botId, readChat: chatId != nil)
        }
    }
    let first = await get(chatId)
    guard chatId != nil, case .failed(let message) = first, message != PreferenceRequest.unreachable else { return first }
    return await get(nil)
  }
}

private struct MentionUndoBody: Encodable { let botId: String; let id: Int; let expectedRevision: Int }
