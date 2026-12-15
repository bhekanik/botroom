import Foundation
import Observation

public struct WorkSnapshot: Equatable, Sendable {
  public let chatId: String?
  public let mine: Bool
  public let workspaceZone: String?
  public let items: [WorkItem]
  public let schedules: [BotSchedule]
  public let proposals: [ScheduleProposalRow]
  public var deliveries: [Delivery] = []
  public var goalCards: [String: String] = [:]

  public var watches: [BotSchedule] { schedules.filter { $0.isWatch && $0.chatId == chatId } }
  public var zone: TimeZone { workspaceZone.flatMap(TimeZone.init(identifier:)) ?? .current }

  static func decode(_ body: Data, botId: String, chatId: String?) -> WorkSnapshot? {
    guard let data = PanelAccess.data(body), data["bots"] is [Any] else { return nil }
    var snapshot = WorkSnapshot(chatId: chatId, mine: PanelOwner.mine(data, botId: botId),
                        workspaceZone: JSON.string((data["settings"] as? [String: Any])?["timezone"]),
                        items: JSON.objects(data["work"]).compactMap(WorkItem.init),
                        schedules: JSON.objects(data["schedules"]).compactMap(BotSchedule.init).filter { $0.botId == botId },
                        proposals: JSON.objects(data["scheduleProposals"]).compactMap(ScheduleProposalRow.init).filter { $0.chatId == chatId })
    snapshot.deliveries = Array(JSON.objects(data["deliveries"]).compactMap(Delivery.init).filter { $0.botId == botId }.prefix(Delivery.shown))
    var goalCards: [String: String] = [:]
    if let chatId {
      for card in JSON.objects(data["policyCards"]) {
        guard JSON.string(card["chatId"]) == chatId,
              let id = JSON.string(card["id"]),
              let payload = card["payload"] as? [String: Any],
              JSON.string(payload["kind"]) == "task",
              let goal = payload["goal"] as? [String: Any],
              let workItemId = JSON.string(goal["workItemId"]),
              goalCards[workItemId] == nil else { continue }
        goalCards[workItemId] = "policy-\(id)"
      }
    }
    snapshot.goalCards = goalCards
    return snapshot
  }
}

public enum SchedulePreview: Equatable, Sendable { case runs([Date]), failed(String), dropped }

@MainActor @Observable
public final class BotWorkStore {
  public struct Pending: Equatable, Sendable {
    public enum Action: Equatable, Sendable { case toggle, remove, run, snooze, skip, standing, edit, delete, create }
    public let id: String
    public let action: Action
    public init(id: String, action: Action) { self.id = id; self.action = action }
  }

  public enum RunAsk: Equatable, Sendable { case started, refused(String), unconfirmed, dropped }

  public let botId: String
  public private(set) var pending: Pending?
  public private(set) var problems: [String: String] = [:]
  public private(set) var notice: ProfileNotice?
  public var value: WorkSnapshot? { readback.value }
  public var fresh: Bool { readback.fresh }
  public var busy: Bool { readback.busy }
  public var readError: String? { readback.error }

  nonisolated static let unreadable = "Couldn’t load this bot’s work. Check again."
  static let unconfirmed = "Couldn’t confirm the schedule. Check it before trying again."
  static let notYours = "Set up by someone else. It runs as them, so only they can change it."
  static let noChat = "Could not open this chat. Try again."
  static let undoSkipped = "It changed again since; undo skipped"

  private enum Undoable { case edit(BotSchedule, audit: Int), delete(BotSchedule, audit: Int) }

  private let access: PanelAccess
  private let chatId: @MainActor (String) -> String?
  private let openChat: @MainActor (String) async -> String?
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let readback: PreferenceReadback<WorkSnapshot>
  private var runs: [String: String] = [:]
  private var undoable: Undoable?
  private var generation = 0
  private var watchers = 0

  init(botId: String, access: PanelAccess, chatId: @escaping @MainActor (String) -> String?, openChat: @escaping @MainActor (String) async -> String?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.access = access; self.chatId = chatId; self.openChat = openChat
    self.isCurrent = isCurrent; self.onSignedOut = onSignedOut
    readback = PreferenceReadback(unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      let chat = await chatId(botId)
      return await access.read(PanelAccess.workspace(chat), unreadable: Self.unreadable) { WorkSnapshot.decode($0, botId: botId, chatId: chat) }
    }
  }

  func suspend() {
    readback.suspend(); generation &+= 1
    pending = nil; problems = [:]; notice = nil; undoable = nil
  }

  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }

  public func refresh() async { await readback.refresh() }
  public func dismissNotice() { notice = nil; undoable = nil }
  public func clearProblem(_ key: String) { problems[key] = nil }

  public func watch() async {
    if watchers == 0 { problems = [:]; dismissNotice() }
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  @discardableResult public func setEnabled(_ schedule: BotSchedule, _ enabled: Bool) async -> ChangeOutcome {
    await change(schedule.id, action: .toggle, path: "\(Self.path(schedule))/enabled", body: ["enabled": enabled], decode: PanelAccess.accepted,
                 already: { $0.schedules.first { $0.id == schedule.id }?.enabled == enabled }) { now in
      now.schedules.first { $0.id == schedule.id }?.enabled == enabled
    }.0
  }

  @discardableResult public func removeWatch(_ schedule: BotSchedule) async -> ChangeOutcome {
    guard schedule.runsAsYou else { return refuse(schedule.id, Self.notYours) }
    let (outcome, receipt) = await change(schedule.id, action: .remove, path: "\(Self.path(schedule))/delete", body: ["expectedRevision": schedule.revision], decode: ScheduleReceipt.decode) { now in
      !now.schedules.contains { $0.id == schedule.id }
    }
    guard outcome == .done else { return outcome }
    undoable = receipt?.auditId.map { .delete(schedule, audit: $0) }
    notice = ProfileNotice(words: "Watch removed", canUndo: undoable != nil)
    return .done
  }

  @discardableResult public func setStanding(_ schedule: BotSchedule, _ tools: Set<String>) async -> ChangeOutcome {
    guard schedule.runsAsYou, let watch = schedule.watch else { return refuse(schedule.id, Self.notYours) }
    struct Body: Encodable, Sendable { let standing: [String]; let expectedRevision: Int }
    let ordered = watch.choices.map(\.tool).filter(tools.contains)
    return await change(schedule.id, action: .standing, path: "\(Self.path(schedule))/standing", body: Body(standing: ordered, expectedRevision: schedule.revision), decode: PanelAccess.accepted) { now in
      guard let held = now.schedules.first(where: { $0.id == schedule.id }), let granted = held.watch?.granted else { return false }
      return Set(granted) == Set(ordered) && (held.revision > schedule.revision || Set(granted) == Set(watch.granted))
    }.0
  }

  public func runNow(_ schedule: BotSchedule) async -> RunAsk {
    guard pending == nil, schedule.canRunNow, isCurrent() else { return .dropped }
    let operation = runs[schedule.id] ?? CommandClient.newOperationId()
    runs[schedule.id] = operation
    let started = generation
    pending = Pending(id: schedule.id, action: .run); problems[schedule.id] = nil; dismissNotice()
    defer { if started == generation { pending = nil } }
    guard let request = PreferenceRequest.json("\(Self.path(schedule))/run", ["operationId": operation]) else { return .dropped }
    let reply = await access.change(request, unreadable: Self.unconfirmed, decode: PanelAccess.accepted)
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value:
      runs[schedule.id] = nil
      notice = ProfileNotice(words: "Run requested.", canUndo: false)
      return .started
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message):
      runs[schedule.id] = nil
      problems[schedule.id] = "Couldn’t run it now. \(message)"
      return .refused(message)
    case .lost:
      problems[schedule.id] = "Couldn’t confirm the run. Press Run now to check the same request."
      return .unconfirmed
    }
  }

  @discardableResult public func snooze(_ schedule: BotSchedule, minutes: Int) async -> ChangeOutcome {
    guard schedule.runsAsYou else { return refuse(schedule.id, Self.notYours) }
    struct Body: Encodable, Sendable { let minutes: Int; let operationId: String }
    let before = schedule.nextDue
    let outcome = await change(
      schedule.id,
      action: .snooze,
      path: "\(Self.path(schedule))/snooze",
      body: Body(minutes: minutes, operationId: CommandClient.newOperationId()),
      decode: PanelAccess.accepted
    ) { now in
      guard let held = now.schedules.first(where: { $0.id == schedule.id }) else { return false }
      return held.nextDue != before
    }.0
    if outcome == .done { notice = ProfileNotice(words: "Snoozed \(minutes) minutes.", canUndo: false) }
    return outcome
  }

  @discardableResult public func skipNext(_ schedule: BotSchedule) async -> ChangeOutcome {
    guard schedule.runsAsYou else { return refuse(schedule.id, Self.notYours) }
    struct Body: Encodable, Sendable { let operationId: String }
    let before = schedule.nextDue
    let outcome = await change(
      schedule.id,
      action: .skip,
      path: "\(Self.path(schedule))/skip",
      body: Body(operationId: CommandClient.newOperationId()),
      decode: PanelAccess.accepted
    ) { now in
      guard let held = now.schedules.first(where: { $0.id == schedule.id }) else { return false }
      return held.nextDue != before || !held.enabled
    }.0
    if outcome == .done { notice = ProfileNotice(words: "Skipped next occurrence.", canUndo: false) }
    return outcome
  }

  public func preview(_ spec: WireValue) async -> SchedulePreview {
    guard let request = PreferenceRequest.json("/api/v1/schedules/preview", ["spec": spec]) else { return .failed(Self.unreadable) }
    let reply = await access.change(request, unreadable: "Couldn’t work out the next runs. Try again.", decode: Self.occurrences)
    guard isCurrent() else { return .dropped }
    switch reply {
    case .value(let dates): return .runs(dates)
    case .signedOut: onSignedOut(); return .dropped
    case .refused(let message), .lost(let message): return .failed(message)
    }
  }

  @discardableResult public func create(_ prompt: String, _ spec: WireValue, requestId: String) async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let prompt: String; let spec: WireValue; let confirmed: Bool; let requestId: String }
    let started = generation
    guard let chat = await openChat(botId) else { return refuse(Self.newKey, Self.noChat) }
    guard started == generation, isCurrent() else { return .dropped }
    if value?.chatId != chat { await readback.refresh() }
    let known = Set((value?.schedules ?? []).map(\.id))
    let wanted = ScheduleSpec(wire: spec)
    let outcome = await change(Self.newKey, action: .create, path: "/api/v1/chats/\(CommandClient.part(chat))/schedules", body: Body(prompt: prompt, spec: spec, confirmed: true, requestId: requestId),
                               decode: PanelAccess.accepted) { now in
      now.schedules.contains { held in !known.contains(held.id) && held.prompt == prompt && wanted.map { held.spec?.means($0) == true } == true }
    }.0
    if outcome == .done { notice = ProfileNotice(words: "Schedule created", canUndo: false) }
    return outcome
  }

  @discardableResult public func edit(_ schedule: BotSchedule, _ prompt: String, _ spec: WireValue) async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let prompt: String; let spec: WireValue; let expectedRevision: Int }
    guard schedule.runsAsYou else { return refuse(schedule.id, Self.notYours) }
    let wanted = ScheduleSpec(wire: spec)
    let (outcome, receipt) = await change(schedule.id, action: .edit, path: "\(Self.path(schedule))/edit", body: Body(prompt: prompt, spec: spec, expectedRevision: schedule.revision),
                                          decode: ScheduleReceipt.decode) { now in
      guard let held = now.schedules.first(where: { $0.id == schedule.id }), let wanted else { return false }
      return held.revision > schedule.revision && held.prompt == prompt && held.spec?.means(wanted) == true
    }
    guard outcome == .done else { return outcome }
    let audit = receipt?.changed == false ? nil : receipt?.auditId
    undoable = audit.map { .edit(schedule, audit: $0) }
    notice = ProfileNotice(words: receipt?.changed == false ? "No changes to save" : schedule.enabled ? "Schedule saved" : "Schedule saved · still paused", canUndo: audit != nil)
    return .done
  }

  @discardableResult public func delete(_ schedule: BotSchedule) async -> ChangeOutcome {
    guard schedule.canDelete(mine: value?.mine == true) else { return refuse(schedule.id, Self.notYours) }
    let (outcome, receipt) = await change(schedule.id, action: .delete, path: "\(Self.path(schedule))/delete", body: ["expectedRevision": schedule.revision], decode: ScheduleReceipt.decode) { now in
      !now.schedules.contains { $0.id == schedule.id }
    }
    guard outcome == .done else { return outcome }
    undoable = receipt?.auditId.map { .delete(schedule, audit: $0) }
    notice = ProfileNotice(words: "Schedule deleted", canUndo: undoable != nil)
    return .done
  }

  @discardableResult public func undoLast() async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let botId: String; let id: Int; let expectedRevision: Int }
    guard let undoable else { return .dropped }
    let (schedule, audit, action): (BotSchedule, Int, Pending.Action) = switch undoable {
    case .edit(let schedule, let audit): (schedule, audit, .edit)
    case .delete(let schedule, let audit): (schedule, audit, .delete)
    }
    let outcome = await change(schedule.id, action: action, path: "/api/v1/preferences/undo", body: Body(botId: botId, id: audit, expectedRevision: audit), decode: PanelAccess.accepted) { now in
      guard let held = now.schedules.first(where: { $0.id == schedule.id }) else { return false }
      guard let before = schedule.spec else { return false }
      return held.prompt == schedule.prompt && held.spec?.means(before) == true
    }.0
    if case .refused = outcome {
      problems[schedule.id] = nil
      notice = ProfileNotice(words: Self.undoSkipped, canUndo: false)
    }
    return outcome
  }

  private func change<Receipt: Sendable>(_ key: String, action: Pending.Action, path: String, body: some Encodable & Sendable, decode: @escaping @Sendable (Data) -> Receipt?,
                                         already: (WorkSnapshot) -> Bool = { _ in false }, landed: (WorkSnapshot) -> Bool) async -> (ChangeOutcome, Receipt?) {
    guard pending == nil, let request = PreferenceRequest.json(path, body) else { return (.dropped, nil) }
    let started = generation
    pending = Pending(id: key, action: action); problems[key] = nil; dismissNotice()
    defer { if started == generation { pending = nil } }
    let ready = await readback.ready()
    guard started == generation, isCurrent() else { return (.dropped, nil) }
    guard ready, let before = value else { return (refuse(key, readback.error ?? PreferenceRequest.unreachable), nil) }
    if already(before) { return (.done, nil) }
    let chat = chatId(botId), botId = botId, access = access
    let result = await readback.change(unconfirmed: Self.unconfirmed, send: {
      await access.change(request, unreadable: Self.unconfirmed, decode: decode)
    }, landed: {
      switch await access.read(PanelAccess.workspace(chat), unreadable: Self.unreadable, decode: { WorkSnapshot.decode($0, botId: botId, chatId: chat) }) {
      case .value(let now): landed(now)
      case .signedOut, .failed: nil
      }
    })
    guard started == generation else { return (.dropped, nil) }
    if case .refused(let message) = result.0 { problems[key] = message }
    return result
  }

  private func refuse(_ key: String, _ message: String) -> ChangeOutcome {
    problems[key] = message
    return .refused(message)
  }

  public static let newKey = "new"
  private static func path(_ schedule: BotSchedule) -> String { "/api/v1/schedules/\(CommandClient.part(schedule.id))" }
  private nonisolated static func occurrences(_ body: Data) -> [Date]? {
    guard let list = PanelAccess.data(body)?["occurrences"] as? [Any] else { return nil }
    return list.compactMap(JSON.date)
  }
}

struct ScheduleReceipt: Sendable {
  let changed: Bool?
  let auditId: Int?

  static func decode(_ body: Data) -> ScheduleReceipt? {
    guard let data = PanelAccess.data(body) else { return nil }
    return ScheduleReceipt(changed: data["changed"] as? Bool, auditId: JSON.count(data["auditId"]))
  }
}
