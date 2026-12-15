import Foundation
import Observation

public enum DreamPreviewReply: Equatable, Sendable { case preview(DreamPreview), failed(String), dropped }

@MainActor @Observable
public final class BotDreamStore {
  public enum Action: Hashable, Sendable { case open, start, stop, exclusion, undo, nightly }

  public let botId: String
  public private(set) var pending: Action?
  public private(set) var problem: String?
  public var value: DreamSnapshot? { readback.value }
  public var fresh: Bool { readback.fresh }
  public var busy: Bool { readback.busy }
  public var readError: String? { readback.error }

  nonisolated static let unreadable = "Couldn’t load dreaming. Check again."
  static let unconfirmed = "Couldn’t confirm the change to dreaming. Check it before trying again."
  static let noChat = "Could not open this chat. Try again."
  static let previewAgain = "Preview this bot’s configuration again."

  private let access: PanelAccess
  private let chatId: @MainActor (String) -> String?
  private let openChat: @MainActor (String) async -> String?
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let readback: PreferenceReadback<DreamSnapshot>
  private var startRequest: (id: String, known: Set<String>)?
  private var exclusionAction: (key: String, id: String)?
  private var generation = 0
  private var watchers = 0

  init(botId: String, access: PanelAccess, chatId: @escaping @MainActor (String) -> String?, openChat: @escaping @MainActor (String) async -> String?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.access = access; self.chatId = chatId; self.openChat = openChat
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    readback = PreferenceReadback(unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      let chat = await chatId(botId)
      return await access.read(PanelAccess.workspace(chat), unreadable: Self.unreadable) { DreamSnapshot.decode($0, botId: botId, chatId: chat) }
    }
  }

  func suspend() {
    readback.suspend(); generation &+= 1
    pending = nil; problem = nil
  }

  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }

  public func refresh() async { await readback.refresh() }
  public func clearProblem() { problem = nil }

  public func watch() async {
    if watchers == 0 { problem = nil }
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  @discardableResult public func openConversation() async -> ChangeOutcome {
    guard pending == nil else { return .dropped }
    let started = generation
    pending = .open; problem = nil
    defer { if started == generation { pending = nil } }
    let chat = await openChat(botId)
    guard started == generation, isCurrent() else { return .dropped }
    guard chat != nil else { problem = Self.noChat; return .refused(Self.noChat) }
    await readback.refresh()
    return .done
  }

  @discardableResult public func start() async -> ChangeOutcome {
    guard let chat = value?.chatId else { return .dropped }
    let known = Set(value?.jobs.map(\.id) ?? [])
    let request = startRequest.flatMap { $0.known == known ? $0.id : nil } ?? CommandClient.newOperationId()
    startRequest = (request, known)
    let outcome = await change(.start, path: "/api/v1/chats/\(CommandClient.part(chat))/dream", body: ["requestId": request]) { now in
      now.jobs.contains { !known.contains($0.id) } || now.running != nil
    }
    if outcome.settled { startRequest = nil }
    return outcome.result
  }

  @discardableResult public func stop(_ job: DreamJob) async -> ChangeOutcome {
    await change(.stop, path: "/api/v1/dream-jobs/\(CommandClient.part(job.id))/stop", body: [String: String](), already: { now in
      now.jobs.first { $0.id == job.id }.map { !$0.running } ?? false
    }) { now in
      now.jobs.first { $0.id == job.id }.map { !$0.running } ?? false
    }.result
  }

  @discardableResult public func setExcluded(_ excluded: Bool) async -> ChangeOutcome {
    guard let conversation = value?.conversation else { return .dropped }
    struct Body: Encodable, Sendable { let excluded: Bool; let expectedRevision: Int; let actionId: String }
    let key = "\(conversation.chatId):\(conversation.revision):\(excluded)"
    let action = exclusionAction?.key == key ? exclusionAction!.id : CommandClient.newOperationId()
    exclusionAction = (key, action)
    let outcome = await change(.exclusion, path: "/api/v1/chats/\(CommandClient.part(conversation.chatId))/dream/exclusion",
                               body: Body(excluded: excluded, expectedRevision: conversation.revision, actionId: action),
                               already: { $0.conversation?.excluded == excluded }) { now in
      now.conversation?.excluded == excluded
    }
    if outcome.settled { exclusionAction = nil }
    return outcome.result
  }

  @discardableResult public func undo(_ job: DreamJob) async -> ChangeOutcome {
    await change(.undo, path: "/api/v1/dream-jobs/\(CommandClient.part(job.id))/undo", body: [String: String](), shows: false,
                 already: { $0.jobs.first { $0.id == job.id }?.rollback?.undoneAt != nil }) { now in
      now.jobs.first { $0.id == job.id }?.rollback?.undoneAt != nil
    }.result
  }

  public func preview(_ time: String) async -> DreamPreviewReply {
    guard pending == nil, let request = PreferenceRequest.json("\(Self.botPath(botId))/dream/preview", ["time": time]) else { return .dropped }
    let started = generation
    pending = .nightly
    defer { if started == generation { pending = nil } }
    let reply = await access.change(request, unreadable: "Couldn’t read the preview. Try again.", decode: DreamPreview.decode)
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let preview): return preview.botId == botId ? .preview(preview) : .failed(Self.previewAgain)
    case .signedOut: onSignedOut(); return .dropped
    case .refused(let message), .lost(let message): return .failed(message)
    }
  }

  @discardableResult public func configure(_ preview: DreamPreview, time: String) async -> ChangeOutcome {
    guard preview.botId == botId, preview.time == time else { return .refused(Self.previewAgain) }
    struct Body: Encodable, Sendable { let previewId: String; let confirmed: Bool }
    return await change(.nightly, path: "\(Self.botPath(botId))/dream/configure", body: Body(previewId: preview.id, confirmed: true), shows: false) { now in
      now.nightly?.enabled == true && now.nightly?.time == preview.time && now.nightly?.timezone == preview.timezone
    }.result
  }

  @discardableResult public func turnOff() async -> ChangeOutcome {
    await change(.nightly, path: "\(Self.botPath(botId))/dream/configure", body: ["enabled": false], shows: false,
                 already: { $0.nightly?.enabled != true }) { $0.nightly?.enabled == false }.result
  }

  private struct Outcome {
    let result: ChangeOutcome
    let settled: Bool
  }

  private func change(_ action: Action, path: String, body: some Encodable & Sendable, shows: Bool = true,
                      already: (DreamSnapshot) -> Bool = { _ in false }, landed: (DreamSnapshot) -> Bool) async -> Outcome {
    guard pending == nil, let request = PreferenceRequest.json(path, body) else { return Outcome(result: .dropped, settled: false) }
    let started = generation
    pending = action
    if shows { problem = nil }
    defer { if started == generation { pending = nil } }
    let ready = await readback.ready()
    guard started == generation, isCurrent() else { return Outcome(result: .dropped, settled: false) }
    guard ready, let before = value else { return fail(readback.error ?? PreferenceRequest.unreachable, shows: shows, settled: false) }
    if already(before) { return Outcome(result: .done, settled: true) }
    let chat = chatId(botId), botId = botId, access = access
    var lost = false
    let result = await readback.change(unconfirmed: Self.unconfirmed, send: {
      let reply = await access.change(request, unreadable: Self.unconfirmed, decode: PanelAccess.accepted)
      if case .lost = reply { lost = true }
      return reply
    }, landed: {
      switch await access.read(PanelAccess.workspace(chat), unreadable: Self.unreadable, decode: { DreamSnapshot.decode($0, botId: botId, chatId: chat) }) {
      case .value(let now): landed(now)
      case .signedOut, .failed: nil
      }
    }).0
    guard started == generation else { return Outcome(result: .dropped, settled: false) }
    if case .refused(let message) = result { return fail(message, shows: shows, settled: !lost) }
    return Outcome(result: result, settled: result == .done)
  }

  private func fail(_ message: String, shows: Bool, settled: Bool) -> Outcome {
    if shows { problem = message }
    return Outcome(result: .refused(message), settled: settled)
  }

  private static func botPath(_ botId: String) -> String { "/api/v1/bots/\(CommandClient.part(botId))" }
}
