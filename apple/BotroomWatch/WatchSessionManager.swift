@preconcurrency import WatchConnectivity
import Foundation
import Observation
import WidgetKit

nonisolated struct WatchBot: Codable, Equatable, Hashable, Identifiable, Sendable {
  let id: String
  let name: String
  let pinned: Bool
  let needsYou: Bool
  let statusLabel: String?
  let preview: String?
  let state: String?
  let unreadCount: Int?
}

nonisolated struct WatchTurn: Codable, Equatable, Hashable, Identifiable, Sendable {
  let id: String
  let botId: String
  let isUser: Bool
  let text: String
  let at: Date
}

nonisolated struct WatchWaitingItem: Codable, Equatable, Hashable, Identifiable, Sendable {
  let id: String
  let botId: String
  let botName: String
  let body: String
}

nonisolated struct WatchPendingMessage: Codable, Equatable, Identifiable, Sendable {
  let id: String
  let botId: String?
  let botName: String
  let text: String
  let createdAt: Date
}

enum WatchDelivery: String {
  case queued = "Queued on Watch"
  case sending = "Sending…"
  case waiting = "Waiting for reply"
  case received = "Note on iPhone"
}

@MainActor
@Observable
final class WatchSessionManager: NSObject, WCSessionDelegate {
  private(set) var signedIn = false
  private(set) var botId: String?
  private(set) var botName = "Botroom"
  private(set) var bots: [WatchBot] = []
  private var waiting: [WatchWaitingItem] = []
  private var hidden = UserDefaults.standard.stringArray(forKey: "watch.hidden") ?? []
  var waitingItems: [WatchWaitingItem] { waiting.filter { !hidden.contains($0.id) } }

  func showsNeed(for bot: WatchBot) -> Bool {
    guard bot.needsYou else { return false }
    return !waiting.contains { $0.botId == bot.id } || waitingItems.contains { $0.botId == bot.id }
  }

  func dismiss(_ item: WatchWaitingItem) {
    hidden = Array((hidden + [item.id]).suffix(200))
    UserDefaults.standard.set(hidden, forKey: "watch.hidden")
    syncWidgetSnapshot()
  }
  private(set) var selectedBotId: String?
  private var totalNeeds = 0
  var needsYouCount: Int { max(0, totalNeeds - (waiting.count - waitingItems.count)) }
  private(set) var activeCallBot: String?
  private(set) var pendingCount = 0
  private var pendingRecordingBotIds = Set<String>()
  private var receivedNoteFor: String?
  private(set) var pendingMessages: [WatchPendingMessage] = []
  private(set) var transferError: String?
  private(set) var lastSentAt: Date?
  private(set) var hapticsEnabled = UserDefaults.standard.object(forKey: "watch.hapticsEnabled") as? Bool ?? true
  private(set) var reduceMotion = UserDefaults.standard.bool(forKey: "watch.reduceMotion")
  private(set) var lastInputId: String?
  private(set) var isPhoneReachable = false
  private(set) var awaitingReplyBotId: String?
  private(set) var turnsByBot: [String: [WatchTurn]] = [:]
  private(set) var replyFeedbackId: String?
  var onBotReply: ((_ botId: String, _ text: String, _ turnId: String) -> Void)?
  var activeRecordingId: UUID?
  private var inFlightVoiceTurnIds: Set<UUID> = []
  private var inFlightMessageIds: Set<String> = []
  private var replyWait: Task<Void, Never>?
  private static let replyWaitLimit: Duration = .seconds(90)

  func turns(for botId: String) -> [WatchTurn] {
    turnsByBot[botId] ?? []
  }

  var transferring: Bool { isPhoneReachable && transferError == nil }
  var awaitingAcknowledgement: Bool { !inFlightMessageIds.isEmpty || !inFlightVoiceTurnIds.isEmpty }

  func delivery(to botId: String) -> WatchDelivery? {
    if pendingMessages.contains(where: { $0.botId == botId }) || pendingRecordingBotIds.contains(botId) {
      return transferring ? .sending : .queued
    }
    if awaitingReplyBotId == botId { return .waiting }
    return receivedNoteFor == botId ? .received : nil
  }

  var selectedBot: WatchBot? {
    if let selectedBotId, let matched = bots.first(where: { $0.id == selectedBotId }) {
      return matched
    }
    if let botId, let matched = bots.first(where: { $0.id == botId }) {
      return matched
    }
    return bots.first(where: \.pinned) ?? bots.first
  }

  var activeBotId: String? {
    selectedBot?.id ?? botId
  }

  var selectedBotName: String {
    selectedBot?.name ?? botName
  }

  private nonisolated struct PhoneSnapshot: Sendable {
    let signedIn: Bool
    let botId: String?
    let botName: String?
    let needsYouCount: Int
    let hapticsEnabled: Bool?
    let reduceMotion: Bool?
    let activeCallBot: String?
    let hasRoster: Bool
    let bots: [WatchBot]
    let waiting: [WatchWaitingItem]

    init(_ context: [String: Any]) {
      signedIn = context["signedIn"] as? Bool ?? false
      botId = context["botId"] as? String
      botName = context["botName"] as? String
      needsYouCount = context["needsYouCount"] as? Int ?? 0
      hapticsEnabled = context["hapticsEnabled"] as? Bool
      reduceMotion = context["reduceMotion"] as? Bool
      activeCallBot = context["activeCallBot"] as? String
      hasRoster = context["bots"] is [[String: Any]]
      let rawBots = context["bots"] as? [[String: Any]] ?? []
      bots = rawBots.compactMap { entry in
        guard let id = entry["id"] as? String, let name = entry["name"] as? String else { return nil }
        return WatchBot(
          id: id,
          name: name,
          pinned: entry["pinned"] as? Bool ?? false,
          needsYou: entry["needsYou"] as? Bool ?? false,
          statusLabel: entry["statusLabel"] as? String,
          preview: entry["preview"] as? String,
          state: entry["state"] as? String,
          unreadCount: entry["unreadCount"] as? Int
        )
      }
      let rawWaiting = context["waiting"] as? [[String: Any]] ?? []
      waiting = rawWaiting.compactMap { entry in
        guard let id = entry["id"] as? String,
              let botId = entry["botId"] as? String,
              let botName = entry["botName"] as? String,
              let body = entry["body"] as? String else { return nil }
        return WatchWaitingItem(id: id, botId: botId, botName: botName, body: body)
      }
    }
  }

  override init() {
    super.init()
    signedIn = UserDefaults.standard.bool(forKey: "watch.signedIn")
    botId = UserDefaults.standard.string(forKey: "watch.botId")
    selectedBotId = UserDefaults.standard.string(forKey: "watch.selectedBotId")
    if let savedName = UserDefaults.standard.string(forKey: "watch.botName"), !savedName.isEmpty {
      botName = savedName
    }
    if let data = UserDefaults.standard.data(forKey: "watch.bots"),
       let decoded = try? JSONDecoder().decode([WatchBot].self, from: data) {
      bots = decoded
    }
    if let data = UserDefaults.standard.data(forKey: "watch.waiting"),
       let decoded = try? JSONDecoder().decode([WatchWaitingItem].self, from: data) {
      waiting = decoded
    }
    if signedIn {
      totalNeeds = UserDefaults.standard.object(forKey: "watch.needsYouCount") as? Int
        ?? bots.filter(\.needsYou).count
    }
    if let data = UserDefaults.standard.data(forKey: "watch.pendingMessages"),
       let decoded = try? JSONDecoder().decode([WatchPendingMessage].self, from: data) {
      pendingMessages = decoded
    }
    if let data = UserDefaults.standard.data(forKey: "watch.turnsByBot"),
       let decoded = try? JSONDecoder().decode([String: [WatchTurn]].self, from: data) {
      turnsByBot = decoded
    }
    refreshPendingCount()
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
  }

  func selectBot(id: String) {
    selectedBotId = id
    UserDefaults.standard.set(id, forKey: "watch.selectedBotId")
    syncWidgetSnapshot()
  }

  private func syncWidgetSnapshot() {
    let top = waitingItems.first
    WatchWidgetSnapshot.save(WatchWidgetSnapshot(
      signedIn: signedIn,
      needsYouCount: max(needsYouCount, waitingItems.count),
      selectedBotName: selectedBotName,
      topWaitingBotName: top?.botName,
      topWaitingBody: top?.body,
      updatedAt: Date()
    ))
    WidgetCenter.shared.reloadAllTimelines()
  }

  func sendDictatedMessage(_ rawText: String, toBotId explicitBotId: String? = nil) {
    let trimmed = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    let targetId = explicitBotId ?? activeBotId
    let targetBot = bots.first { $0.id == targetId }
    let targetName = targetBot?.name ?? (explicitBotId == nil ? selectedBotName : "Botroom")
    let item = WatchPendingMessage(
      id: UUID().uuidString.lowercased(),
      botId: targetId,
      botName: targetName,
      text: trimmed,
      createdAt: Date()
    )
    if let targetId {
      appendTurn(WatchTurn(id: "u-\(item.id)", botId: targetId, isUser: true, text: trimmed, at: item.createdAt))
      awaitReply(from: targetId)
    }
    pendingMessages.append(item)
    lastInputId = item.id
    persistPendingMessages()
    transferError = nil
    dispatch(item)
  }

  func requestPhoneCall(botId: String, completion: @escaping @MainActor (Bool) -> Void) {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated, WCSession.default.isReachable else {
      completion(false)
      return
    }
    WCSession.default.sendMessage(
      ["kind": "start_call", "botId": botId],
      replyHandler: { reply in
        let started = reply["started"] as? Bool ?? false
        Task { @MainActor in
          completion(started)
        }
      },
      errorHandler: { _ in
        Task { @MainActor in
          completion(false)
        }
      }
    )
  }

  private func awaitReply(from botId: String) {
    awaitingReplyBotId = botId
    replyWait?.cancel()
    replyWait = Task { [weak self] in
      try? await Task.sleep(for: Self.replyWaitLimit)
      guard !Task.isCancelled, let self, self.awaitingReplyBotId == botId else { return }
      self.awaitingReplyBotId = nil
    }
  }

  func dismissTransferError() { transferError = nil }

  func discardQueued() {
    guard !awaitingAcknowledgement else { return }
    let recordings = WatchRecording.loadPending().filter { $0.id != activeRecordingId && !inFlightVoiceTurnIds.contains($0.id) }
    let recordingIds = Set(recordings.map(\.id.uuidString))
    let messageIds = Set(pendingMessages.map(\.id))
    if WCSession.isSupported() {
      for transfer in WCSession.default.outstandingFileTransfers where recordingIds.contains(transfer.file.metadata?["recordingId"] as? String ?? "") {
        transfer.cancel()
      }
      for transfer in WCSession.default.outstandingUserInfoTransfers where messageIds.contains(transfer.userInfo["id"] as? String ?? "") {
        transfer.cancel()
      }
    }
    for recording in recordings { recording.remove() }
    pendingMessages = []
    persistPendingMessages()
    let turnIds = Set(messageIds.map { "u-\($0)" })
    turnsByBot = turnsByBot.mapValues { turns in turns.filter { !turnIds.contains($0.id) } }
    persistTurns()
    awaitingReplyBotId = nil
    transferError = nil
    refreshPendingCount()
  }

  @discardableResult private func appendTurn(_ turn: WatchTurn) -> Bool {
    var list = turnsByBot[turn.botId] ?? []
    if list.contains(where: { $0.id == turn.id }) { return false }
    if turn.botId == receivedNoteFor { receivedNoteFor = nil }
    list.append(turn)
    if list.count > 12 {
      list.removeFirst(list.count - 12)
    }
    turnsByBot[turn.botId] = list
    persistTurns()
    return true
  }

  private func persistTurns() {
    if let data = try? JSONEncoder().encode(turnsByBot) {
      UserDefaults.standard.set(data, forKey: "watch.turnsByBot")
    }
  }

  func sendVoiceTurn(_ recording: WatchRecording) {
    let targetId = recording.botId ?? activeBotId
    if let targetId {
      awaitReply(from: targetId)
    }
    transferError = nil
    refreshPendingCount()
    guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    if WCSession.default.isReachable,
       let data = try? Data(contentsOf: recording.audioURL),
       !data.isEmpty,
       data.count <= 60_000 {
      var payload: [String: Any] = [
        "kind": "voice_turn",
        "id": recording.id.uuidString,
        "startedAt": recording.startedAt.timeIntervalSince1970,
        "duration": recording.duration,
        "audio": data,
      ]
      if let targetId {
        payload["botId"] = targetId
      }
      let recordingId = recording.id
      inFlightVoiceTurnIds.insert(recordingId)
      WCSession.default.sendMessage(
        payload,
        replyHandler: { reply in
          let acknowledged = (reply["ackRecordingId"] as? String).flatMap(UUID.init(uuidString:)) == recordingId
          Task { @MainActor in
            self.inFlightVoiceTurnIds.remove(recordingId)
            guard acknowledged else {
              self.transferError = "The recording is still on your Watch. Open Botroom on iPhone to try again."
              return
            }
            self.markRecordingAcknowledged(id: recordingId)
          }
        },
        errorHandler: { _ in
          Task { @MainActor in
            self.inFlightVoiceTurnIds.remove(recordingId)
            self.queuePending()
          }
        }
      )
      return
    }
    queuePending()
  }

  private func markRecordingAcknowledged(id: UUID) {
    guard id != activeRecordingId, let item = WatchRecording.loadPending().first(where: { $0.id == id }) else { return }
    item.remove()
    if item.kind == .voiceNote { receivedNoteFor = item.botId }
    lastSentAt = Date()
    transferError = nil
    refreshPendingCount()
  }

  private func recordUserTranscript(id: String, botId: String, text: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    guard appendTurn(WatchTurn(id: "u-\(id)", botId: botId, isUser: true, text: trimmed, at: Date())) else { return }
    awaitReply(from: botId)
    transferError = nil
  }

  private func recordVoiceError(botId: String?, message: String) {
    if botId == nil || awaitingReplyBotId == botId {
      awaitingReplyBotId = nil
    }
    transferError = message
  }

  private func recordBotReply(id: String, botId: String, text: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    let turn = WatchTurn(id: "b-\(id)", botId: botId, isUser: false, text: trimmed, at: Date())
    guard appendTurn(turn) else { return }
    if awaitingReplyBotId == botId {
      awaitingReplyBotId = nil
      if activeBotId == botId { replyFeedbackId = turn.id }
    }
    onBotReply?(botId, trimmed, turn.id)
  }

  private static func payload(for item: WatchPendingMessage) -> [String: Any] {
    var payload: [String: Any] = ["kind": "message", "id": item.id, "text": item.text]
    if let botId = item.botId { payload["botId"] = botId }
    return payload
  }

  private func dispatch(_ item: WatchPendingMessage) {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    guard !inFlightMessageIds.contains(item.id) else { return }
    if WCSession.default.isReachable {
      let messageId = item.id
      inFlightMessageIds.insert(messageId)
      WCSession.default.sendMessage(
        Self.payload(for: item),
        replyHandler: { reply in
          let acknowledged = (reply["ackMessageId"] as? String) == messageId
          Task { @MainActor in
            self.inFlightMessageIds.remove(messageId)
            guard acknowledged else {
              if self.pendingMessages.contains(where: { $0.id == messageId }) {
                self.transferError = "The message is still on your Watch. Open Botroom on iPhone to try again."
              }
              return
            }
            self.markMessageAcknowledged(id: messageId)
          }
        },
        errorHandler: { _ in
          Task { @MainActor in
            self.inFlightMessageIds.remove(messageId)
            guard self.pendingMessages.contains(where: { $0.id == messageId }) else { return }
            WCSession.default.transferUserInfo(Self.payload(for: item))
          }
        }
      )
    } else {
      WCSession.default.transferUserInfo(Self.payload(for: item))
    }
  }

  private func markMessageAcknowledged(id: String) {
    guard let index = pendingMessages.firstIndex(where: { $0.id == id }) else { return }
    pendingMessages.remove(at: index)
    persistPendingMessages()
    lastSentAt = Date()
    transferError = nil
  }

  private func persistPendingMessages() {
    if let data = try? JSONEncoder().encode(pendingMessages) {
      UserDefaults.standard.set(data, forKey: "watch.pendingMessages")
    }
  }

  func queuePending() {
    refreshPendingCount()
    guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    transferError = nil
    let queued = Set(WCSession.default.outstandingFileTransfers.compactMap { $0.file.metadata?["recordingId"] as? String })
    for recording in WatchRecording.loadPending() where recording.id != activeRecordingId && !inFlightVoiceTurnIds.contains(recording.id) && !queued.contains(recording.id.uuidString) {
      var metadata: [String: Any] = [
        "recordingId": recording.id.uuidString,
        "startedAt": recording.startedAt.timeIntervalSince1970,
        "duration": recording.duration,
        "kind": recording.kind.rawValue,
      ]
      if let botId = recording.botId ?? self.activeBotId {
        metadata["botId"] = botId
      }
      WCSession.default.transferFile(recording.audioURL, metadata: metadata)
    }
    let queuedMessages = Set(WCSession.default.outstandingUserInfoTransfers.compactMap { $0.userInfo["id"] as? String })
    for message in pendingMessages where !queuedMessages.contains(message.id) {
      dispatch(message)
    }
    refreshPendingCount()
  }

  func refreshPendingCount() {
    let recordings = WatchRecording.loadPending().filter { $0.id != activeRecordingId }
    pendingCount = recordings.count
    pendingRecordingBotIds = Set(recordings.compactMap(\.botId))
    if let receivedNoteFor, pendingRecordingBotIds.contains(receivedNoteFor) { self.receivedNoteFor = nil }
  }

  private func apply(_ snapshot: PhoneSnapshot) {
    if let enabled = snapshot.hapticsEnabled, enabled != hapticsEnabled {
      hapticsEnabled = enabled
      UserDefaults.standard.set(enabled, forKey: "watch.hapticsEnabled")
    }
    if let reduced = snapshot.reduceMotion, reduced != reduceMotion {
      reduceMotion = reduced
      UserDefaults.standard.set(reduced, forKey: "watch.reduceMotion")
    }
    signedIn = snapshot.signedIn
    botId = snapshot.botId
    if let name = snapshot.botName, !name.isEmpty {
      botName = name
    }
    if snapshot.hasRoster || !snapshot.signedIn {
      bots = snapshot.bots
      if let data = try? JSONEncoder().encode(bots) {
        UserDefaults.standard.set(data, forKey: "watch.bots")
      }
    }
    waiting = snapshot.waiting
    if let data = try? JSONEncoder().encode(waiting) {
      UserDefaults.standard.set(data, forKey: "watch.waiting")
    }
    if let currentSelected = selectedBotId, !bots.contains(where: { $0.id == currentSelected }) {
      selectedBotId = snapshot.botId ?? bots.first(where: \.pinned)?.id ?? bots.first?.id
      UserDefaults.standard.set(selectedBotId, forKey: "watch.selectedBotId")
    } else if selectedBotId == nil {
      selectedBotId = snapshot.botId ?? bots.first(where: \.pinned)?.id ?? bots.first?.id
      UserDefaults.standard.set(selectedBotId, forKey: "watch.selectedBotId")
    }
    totalNeeds = signedIn ? max(0, snapshot.needsYouCount) : 0
    UserDefaults.standard.set(totalNeeds, forKey: "watch.needsYouCount")
    activeCallBot = snapshot.activeCallBot?.isEmpty == false ? snapshot.activeCallBot : nil
    UserDefaults.standard.set(signedIn, forKey: "watch.signedIn")
    UserDefaults.standard.set(botId, forKey: "watch.botId")
    UserDefaults.standard.set(botName, forKey: "watch.botName")
    syncWidgetSnapshot()
    queuePending()
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    let message = error?.localizedDescription
    let reachable = state == .activated && session.isReachable
    let context = state == .activated ? session.receivedApplicationContext : [:]
    let hasSession = context["signedIn"] is Bool
    let snapshot = PhoneSnapshot(context)
    Task { @MainActor in
      self.transferError = message
      self.isPhoneReachable = reachable
      if state == .activated {
        if hasSession {
          self.apply(snapshot)
        } else {
          self.syncWidgetSnapshot()
          self.queuePending()
        }
      }
    }
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    let reachable = session.isReachable
    Task { @MainActor in
      self.isPhoneReachable = reachable
      if reachable {
        self.queuePending()
      }
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    let snapshot = PhoneSnapshot(applicationContext)
    Task { @MainActor in
      self.apply(snapshot)
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    let kind = message["kind"] as? String
    if kind == "bot_reply",
       let botId = message["botId"] as? String,
       let text = message["text"] as? String {
      let replyId = (message["replyId"] as? String) ?? UUID().uuidString.lowercased()
      Task { @MainActor in
        self.recordBotReply(id: replyId, botId: botId, text: text)
      }
      return
    }
    if kind == "user_transcript",
       let botId = message["botId"] as? String,
       let text = message["text"] as? String {
      let turnId = (message["turnId"] as? String) ?? UUID().uuidString.lowercased()
      Task { @MainActor in
        self.recordUserTranscript(id: turnId, botId: botId, text: text)
      }
      return
    }
    if kind == "voice_error", let text = message["message"] as? String {
      let botId = message["botId"] as? String
      Task { @MainActor in
        self.recordVoiceError(botId: botId, message: text)
      }
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    let kind = userInfo["kind"] as? String
    if kind == "bot_reply",
       let botId = userInfo["botId"] as? String,
       let text = userInfo["text"] as? String {
      let replyId = (userInfo["replyId"] as? String) ?? UUID().uuidString.lowercased()
      Task { @MainActor in
        self.recordBotReply(id: replyId, botId: botId, text: text)
      }
      return
    }
    if kind == "user_transcript",
       let botId = userInfo["botId"] as? String,
       let text = userInfo["text"] as? String {
      let turnId = (userInfo["turnId"] as? String) ?? UUID().uuidString.lowercased()
      Task { @MainActor in
        self.recordUserTranscript(id: turnId, botId: botId, text: text)
      }
      return
    }
    if kind == "voice_error", let text = userInfo["message"] as? String {
      let botId = userInfo["botId"] as? String
      Task { @MainActor in
        self.recordVoiceError(botId: botId, message: text)
      }
      return
    }
    if let ackMessageId = userInfo["ackMessageId"] as? String {
      Task { @MainActor in
        self.markMessageAcknowledged(id: ackMessageId)
      }
      return
    }
    guard let raw = userInfo["ackRecordingId"] as? String, let id = UUID(uuidString: raw) else { return }
    Task { @MainActor in
      self.markRecordingAcknowledged(id: id)
    }
  }

  nonisolated func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
    guard let error else { return }
    let message = error.localizedDescription
    let recordingId = fileTransfer.file.metadata?["recordingId"] as? String
    Task { @MainActor in
      guard recordingId == nil || WatchRecording.loadPending().contains(where: { $0.id.uuidString == recordingId }) else { return }
      self.transferError = "Waiting to send to iPhone: \(message)"
    }
  }
}
