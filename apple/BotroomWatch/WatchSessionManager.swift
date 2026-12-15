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

@MainActor
@Observable
final class WatchSessionManager: NSObject, WCSessionDelegate {
  private(set) var signedIn = false
  private(set) var botId: String?
  private(set) var botName = "Botroom"
  private(set) var bots: [WatchBot] = []
  private(set) var waitingItems: [WatchWaitingItem] = []
  private(set) var selectedBotId: String?
  private(set) var needsYouCount = 0
  private(set) var activeCallBot: String?
  private(set) var pendingCount = 0
  private(set) var pendingMessages: [WatchPendingMessage] = []
  private(set) var transferError: String?
  private(set) var lastSentAt: Date?
  private(set) var lastSentBotName: String?
  private(set) var isPhoneReachable = false
  var activeRecordingId: UUID?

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
    let activeCallBot: String?
    let bots: [WatchBot]
    let waiting: [WatchWaitingItem]

    init(_ context: [String: Any]) {
      signedIn = context["signedIn"] as? Bool ?? false
      botId = context["botId"] as? String
      botName = context["botName"] as? String
      needsYouCount = context["needsYouCount"] as? Int ?? 0
      activeCallBot = context["activeCallBot"] as? String
      let rawBots = context["bots"] as? [[String: Any]] ?? []
      bots = rawBots.compactMap { entry in
        guard let id = entry["id"] as? String, let name = entry["name"] as? String else { return nil }
        return WatchBot(
          id: id,
          name: name,
          pinned: entry["pinned"] as? Bool ?? false,
          needsYou: entry["needsYou"] as? Bool ?? false,
          statusLabel: entry["statusLabel"] as? String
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
      waitingItems = decoded
    }
    if let data = UserDefaults.standard.data(forKey: "watch.pendingMessages"),
       let decoded = try? JSONDecoder().decode([WatchPendingMessage].self, from: data) {
      pendingMessages = decoded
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
    let targetBot = explicitBotId.flatMap { id in bots.first(where: { $0.id == id }) } ?? selectedBot
    let targetId = targetBot?.id ?? explicitBotId ?? activeBotId
    let targetName = targetBot?.name ?? selectedBotName
    let item = WatchPendingMessage(
      id: UUID().uuidString.lowercased(),
      botId: targetId,
      botName: targetName,
      text: trimmed,
      createdAt: Date()
    )
    pendingMessages.append(item)
    persistPendingMessages()
    transferError = nil
    dispatch(item)
  }

  private func dispatch(_ item: WatchPendingMessage) {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    var payload: [String: Any] = [
      "kind": "message",
      "id": item.id,
      "text": item.text,
    ]
    if let botId = item.botId {
      payload["botId"] = botId
    }
    if WCSession.default.isReachable {
      let fallbackPayload = payload
      let messageId = item.id
      let destName = item.botName
      WCSession.default.sendMessage(
        payload,
        replyHandler: { reply in
          let acked = (reply["ackMessageId"] as? String) ?? messageId
          Task { @MainActor in
            self.markMessageAcknowledged(id: acked, botName: destName)
          }
        },
        errorHandler: { _ in
          WCSession.default.transferUserInfo(fallbackPayload)
        }
      )
    } else {
      WCSession.default.transferUserInfo(payload)
    }
  }

  private func markMessageAcknowledged(id: String, botName: String? = nil) {
    let matched = pendingMessages.first(where: { $0.id == id })
    pendingMessages.removeAll { $0.id == id }
    persistPendingMessages()
    lastSentAt = Date()
    lastSentBotName = botName ?? matched?.botName ?? selectedBotName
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
    for recording in WatchRecording.loadPending() where recording.id != activeRecordingId && !queued.contains(recording.id.uuidString) {
      var metadata: [String: Any] = [
        "recordingId": recording.id.uuidString,
        "startedAt": recording.startedAt.timeIntervalSince1970,
        "duration": recording.duration,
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
    pendingCount = WatchRecording.loadPending().filter { $0.id != activeRecordingId }.count
  }

  private func apply(_ snapshot: PhoneSnapshot) {
    signedIn = snapshot.signedIn
    botId = snapshot.botId
    if let name = snapshot.botName, !name.isEmpty {
      botName = name
    }
    if !snapshot.bots.isEmpty || !snapshot.signedIn {
      bots = snapshot.bots
      if let data = try? JSONEncoder().encode(bots) {
        UserDefaults.standard.set(data, forKey: "watch.bots")
      }
    }
    waitingItems = snapshot.waiting
    if let data = try? JSONEncoder().encode(waitingItems) {
      UserDefaults.standard.set(data, forKey: "watch.waiting")
    }
    if let currentSelected = selectedBotId, !bots.contains(where: { $0.id == currentSelected }) {
      selectedBotId = snapshot.botId ?? bots.first(where: \.pinned)?.id ?? bots.first?.id
      UserDefaults.standard.set(selectedBotId, forKey: "watch.selectedBotId")
    } else if selectedBotId == nil {
      selectedBotId = snapshot.botId ?? bots.first(where: \.pinned)?.id ?? bots.first?.id
      UserDefaults.standard.set(selectedBotId, forKey: "watch.selectedBotId")
    }
    needsYouCount = max(0, snapshot.needsYouCount)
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
    let snapshot = PhoneSnapshot(state == .activated ? session.receivedApplicationContext : [:])
    Task { @MainActor in
      self.transferError = message
      self.isPhoneReachable = reachable
      if state == .activated {
        if snapshot.signedIn || snapshot.botId != nil || !snapshot.bots.isEmpty {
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

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    if let ackMessageId = userInfo["ackMessageId"] as? String {
      Task { @MainActor in
        self.markMessageAcknowledged(id: ackMessageId)
      }
      return
    }
    guard let raw = userInfo["ackRecordingId"] as? String, let id = UUID(uuidString: raw) else { return }
    Task { @MainActor in
      if let item = WatchRecording.loadPending().first(where: { $0.id == id }) {
        item.remove()
      }
      self.lastSentAt = Date()
      self.lastSentBotName = self.selectedBotName
      self.refreshPendingCount()
    }
  }

  nonisolated func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
    guard let error else { return }
    let message = error.localizedDescription
    Task { @MainActor in
      self.transferError = "Waiting to send to iPhone: \(message)"
    }
  }
}
