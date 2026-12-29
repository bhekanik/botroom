#if os(iOS)
@preconcurrency import WatchConnectivity
import Foundation
import os

enum WatchVoiceTurnResult: Sendable {
  case sent(botId: String, transcript: String)
  case retry
  case drop(reason: String)
}

@MainActor
final class WatchSessionBridge: NSObject, WCSessionDelegate {
  static let shared = WatchSessionBridge()
  private static let botGoneMessage = "This bot is no longer in Botroom, so your message was not sent."
  private nonisolated static let logger = Logger(subsystem: "xyz.planetaryescape.Botroom", category: "watch-bridge")

  nonisolated struct InboxItem: Codable, Sendable, Identifiable {
    let id: UUID
    let startedAt: Date
    let durationSec: Int
    let botId: String?
    let kind: String

    init(id: UUID, startedAt: Date, durationSec: Int, botId: String?, kind: String = "voice_note") {
      self.id = id
      self.startedAt = startedAt
      self.durationSec = durationSec
      self.botId = botId
      self.kind = kind
    }

    private enum CodingKeys: String, CodingKey {
      case id, startedAt, durationSec, botId, kind
    }

    init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      id = try container.decode(UUID.self, forKey: .id)
      startedAt = try container.decode(Date.self, forKey: .startedAt)
      durationSec = try container.decode(Int.self, forKey: .durationSec)
      botId = try container.decodeIfPresent(String.self, forKey: .botId)
      kind = try container.decodeIfPresent(String.self, forKey: .kind) ?? "voice_note"
    }

    var audioURL: URL { Self.directory.appendingPathComponent(id.uuidString).appendingPathExtension("m4a") }
    var metadataURL: URL { Self.directory.appendingPathComponent(id.uuidString).appendingPathExtension("json") }

    static var directory: URL {
      URL.applicationSupportDirectory.appendingPathComponent("BotroomWatchInbox", isDirectory: true)
    }

    static func ensureDirectory() throws {
      var url = Self.directory
      try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    }

    static func loadAll() -> [Self] {
      let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
      return files.filter { $0.pathExtension == "json" && !$0.lastPathComponent.hasPrefix("msg-") }.compactMap { url in
        guard let data = try? Data(contentsOf: url),
              let item = try? JSONDecoder().decode(Self.self, from: data),
              FileManager.default.fileExists(atPath: item.audioURL.path) else { return nil }
        return item
      }.sorted { $0.startedAt < $1.startedAt }
    }

    func remove() {
      try? FileManager.default.removeItem(at: audioURL)
      try? FileManager.default.removeItem(at: metadataURL)
    }
  }

  private nonisolated struct MessageInboxItem: Codable, Sendable {
    let id: String
    let botId: String?
    let text: String
    let createdAt: Date

    var fileURL: URL {
      InboxItem.directory.appendingPathComponent("msg-\(id).json")
    }

    static func save(_ item: Self) throws {
      try InboxItem.ensureDirectory()
      let data = try JSONEncoder().encode(item)
      try data.write(to: item.fileURL, options: [.atomic, .completeFileProtectionUnlessOpen])
    }

    static func loadAll() -> [Self] {
      let files = (try? FileManager.default.contentsOfDirectory(at: InboxItem.directory, includingPropertiesForKeys: nil)) ?? []
      return files.filter { $0.lastPathComponent.hasPrefix("msg-") && $0.pathExtension == "json" }.compactMap { url in
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
      }.sorted { $0.createdAt < $1.createdAt }
    }

    func remove() {
      try? FileManager.default.removeItem(at: fileURL)
    }
  }

  var onSubmitWatchAudio: ((_ botId: String?, _ title: String, _ durationSec: Int, _ data: Data) async -> Bool)?
  var onSubmitWatchVoiceTurn: ((_ botId: String?, _ durationSec: Int, _ data: Data) async -> WatchVoiceTurnResult)?
  var onSubmitWatchMessage: ((_ botId: String?, _ text: String) async -> Bool)?
  var onStartWatchCall: ((_ botId: String?) async -> Bool)?
  var onUnclaimed: (([InboxItem]) -> Void)?
  var isBotGone: ((_ botId: String) -> Bool)?
  private var draining = false
  private var drainingMessages = false
  private var lastContextDigest: String?

  private override init() {
    super.init()
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
  }

  func publishContext(
    signedIn: Bool,
    botId: String?,
    botName: String?,
    needsYouCount: Int,
    hapticsEnabled: Bool,
    reduceMotion: Bool,
    activeCallBot: String?,
    bots: [SharedBotSummary] = [],
    waiting: [SharedWaitingItem] = []
  ) {
    guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    let sortedBots = bots.sorted { a, b in
      if a.pinned != b.pinned { return a.pinned }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
    let botPayload: [[String: Any]] = sortedBots.prefix(20).map { bot in
      var entry: [String: Any] = [
        "id": bot.id,
        "name": bot.name,
        "pinned": bot.pinned,
        "needsYou": bot.needsYou,
        "state": bot.state,
        "unreadCount": bot.unreadCount,
      ]
      if let label = bot.statusLabel, !label.isEmpty {
        entry["statusLabel"] = label
      }
      if let preview = bot.preview, !preview.isEmpty {
        entry["preview"] = String(preview.prefix(280))
      }
      return entry
    }
    let waitingPayload: [[String: Any]] = waiting.prefix(6).map { item in
      [
        "id": item.id,
        "botId": item.botId,
        "botName": item.botName,
        "body": item.body,
      ]
    }
    let botsDigest = sortedBots.prefix(20).map { "\($0.id):\($0.name):\($0.pinned):\($0.needsYou):\($0.unreadCount):\($0.state):\($0.statusLabel ?? ""):\($0.preview ?? "")" }.joined(separator: ",")
    let waitingDigest = waiting.prefix(6).map { "\($0.id):\($0.botName):\($0.body)" }.joined(separator: ",")
    let digest = "\(signedIn)|\(botId ?? "")|\(botName ?? "")|\(needsYouCount)|\(activeCallBot ?? "")|\(botsDigest)|\(waitingDigest)|\(hapticsEnabled)|\(reduceMotion)"
    guard digest != lastContextDigest else { return }
    var context: [String: Any] = [
      "signedIn": signedIn,
      "needsYouCount": needsYouCount,
      "hapticsEnabled": hapticsEnabled,
      "reduceMotion": reduceMotion,
      "bots": botPayload,
      "waiting": waitingPayload,
    ]
    if let botId { context["botId"] = botId }
    if let botName { context["botName"] = botName }
    if let activeCallBot { context["activeCallBot"] = activeCallBot }
    do {
      try WCSession.default.updateApplicationContext(context)
      lastContextDigest = digest
    } catch {
      Self.logger.error("Couldn't push Watch context: \(String(describing: error), privacy: .public)")
    }
  }

  func pushBotReply(botId: String, text: String, replyId: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    let payload: [String: Any] = [
      "kind": "bot_reply",
      "botId": botId,
      "replyId": replyId,
      "text": String(trimmed.prefix(1200)),
    ]
    if WCSession.default.isReachable {
      WCSession.default.sendMessage(payload, replyHandler: nil) { _ in
        WCSession.default.transferUserInfo(payload)
      }
    } else {
      WCSession.default.transferUserInfo(payload)
    }
  }

  func pushUserTranscript(botId: String, text: String, turnId: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    let payload: [String: Any] = [
      "kind": "user_transcript",
      "botId": botId,
      "turnId": turnId,
      "text": String(trimmed.prefix(1200)),
    ]
    if WCSession.default.isReachable {
      WCSession.default.sendMessage(payload, replyHandler: nil) { _ in
        WCSession.default.transferUserInfo(payload)
      }
    } else {
      WCSession.default.transferUserInfo(payload)
    }
  }

  func pushVoiceError(botId: String?, message: String) {
    let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    var payload: [String: Any] = [
      "kind": "voice_error",
      "message": String(trimmed.prefix(240)),
    ]
    if let botId { payload["botId"] = botId }
    if WCSession.default.isReachable {
      WCSession.default.sendMessage(payload, replyHandler: nil) { _ in
        WCSession.default.transferUserInfo(payload)
      }
    } else {
      WCSession.default.transferUserInfo(payload)
    }
  }

  func drainInbox() async {
    await drainMessages()
    guard !draining else { return }
    draining = true
    defer {
      draining = false
      onUnclaimed?(InboxItem.loadAll().filter { item in
        item.kind == "voice_note" && item.botId.map { isBotGone?($0) == true } == true
      })
    }
    let formatter = DateFormatter()
    formatter.dateFormat = "MMM d, HH:mm"
    for item in InboxItem.loadAll() {
      let botGone = item.botId.map { isBotGone?($0) == true } ?? false
      if botGone && item.kind == "voice_note" { continue }
      guard let data = try? Data(contentsOf: item.audioURL), !data.isEmpty else { continue }
      if item.kind == "voice_turn" {
        if botGone {
          pushVoiceError(botId: item.botId, message: Self.botGoneMessage)
          item.remove()
          continue
        }
        guard let submitVoiceTurn = onSubmitWatchVoiceTurn else { continue }
        switch await submitVoiceTurn(item.botId, item.durationSec, data) {
        case .sent(let resolvedBotId, let transcript):
          pushUserTranscript(botId: resolvedBotId, text: transcript, turnId: item.id.uuidString.lowercased())
          item.remove()
        case .drop(let reason):
          pushVoiceError(botId: item.botId, message: reason)
          item.remove()
        case .retry:
          pushVoiceError(botId: item.botId, message: "Waiting to reach Botroom. Will retry automatically.")
          return
        }
        continue
      }
      guard !botGone, let submit = onSubmitWatchAudio else { continue }
      let title = "Watch note · \(formatter.string(from: item.startedAt))"
      let uploaded = await submit(item.botId, title, item.durationSec, data)
      if uploaded {
        item.remove()
      } else {
        break
      }
    }
  }

  @discardableResult
  func drainMessages() async -> Bool {
    guard !drainingMessages, let submit = onSubmitWatchMessage else { return false }
    drainingMessages = true
    defer { drainingMessages = false }
    var allSent = true
    for item in MessageInboxItem.loadAll() {
      if let botId = item.botId, isBotGone?(botId) == true {
        pushVoiceError(botId: botId, message: Self.botGoneMessage)
        item.remove()
        continue
      }
      let ok = await submit(item.botId, item.text)
      if ok {
        item.remove()
      } else {
        allSent = false
        break
      }
    }
    return allSent
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    Task { @MainActor in
      if state == .activated {
        await self.drainInbox()
      }
    }
  }

  nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}

  nonisolated func sessionDidDeactivate(_ session: WCSession) {
    session.activate()
  }

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    let kind = message["kind"] as? String
    if kind == "start_call" {
      let botId = message["botId"] as? String
      nonisolated(unsafe) let reply = replyHandler
      Task { @MainActor in
        let started = await self.onStartWatchCall?(botId) ?? false
        reply(["started": started])
      }
      return
    }
    if kind == "voice_turn",
       let audio = message["audio"] as? Data,
       !audio.isEmpty {
      let id = (message["id"] as? String).flatMap(UUID.init(uuidString:)) ?? UUID()
      let startedAt = (message["startedAt"] as? TimeInterval).map(Date.init(timeIntervalSince1970:)) ?? Date()
      let durationSec = max(0, Int((message["duration"] as? TimeInterval ?? 0).rounded()))
      let botId = message["botId"] as? String
      do {
        try Self.importData(audio, id: id, startedAt: startedAt, durationSec: durationSec, botId: botId, kind: "voice_turn")
        replyHandler(["ackRecordingId": id.uuidString])
        Task { @MainActor in
          await self.drainInbox()
        }
      } catch {
        Self.logger.error("Couldn't import Watch voice turn: \(String(describing: error), privacy: .public)")
        replyHandler(["ok": false])
      }
      return
    }
    guard kind == "message",
          let id = message["id"] as? String,
          let text = message["text"] as? String else {
      replyHandler(["ok": false])
      return
    }
    let botId = message["botId"] as? String
    let item = MessageInboxItem(id: id, botId: botId, text: text, createdAt: Date())
    do {
      try MessageInboxItem.save(item)
    } catch {
      replyHandler(["ok": false])
      return
    }
    nonisolated(unsafe) let reply = replyHandler
    Task { @MainActor in
      let delivered = await self.drainMessages()
      reply(["ackMessageId": id, "delivered": delivered])
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    guard (userInfo["kind"] as? String) == "message",
          let id = userInfo["id"] as? String,
          let text = userInfo["text"] as? String else { return }
    let botId = userInfo["botId"] as? String
    let item = MessageInboxItem(id: id, botId: botId, text: text, createdAt: Date())
    do {
      try MessageInboxItem.save(item)
      session.transferUserInfo(["ackMessageId": id])
      Task { @MainActor in
        await self.drainMessages()
      }
    } catch {
      Self.logger.error("Couldn't save Watch message: \(String(describing: error), privacy: .public)")
    }
  }

  nonisolated func session(_ session: WCSession, didReceive file: WCSessionFile) {
    do {
      let id = try Self.importFile(file)
      session.transferUserInfo(["ackRecordingId": id.uuidString])
      Task { @MainActor in
        await self.drainInbox()
      }
    } catch {
      Self.logger.error("Couldn't import Watch recording: \(String(describing: error), privacy: .public)")
    }
  }

  private nonisolated static func importData(
    _ data: Data,
    id: UUID,
    startedAt: Date,
    durationSec: Int,
    botId: String?,
    kind: String
  ) throws {
    let item = InboxItem(id: id, startedAt: startedAt, durationSec: durationSec, botId: botId, kind: kind)
    try InboxItem.ensureDirectory()
    if !FileManager.default.fileExists(atPath: item.audioURL.path) {
      try data.write(to: item.audioURL, options: [.atomic, .completeFileProtectionUnlessOpen])
    }
    try JSONEncoder().encode(item).write(to: item.metadataURL, options: [.atomic, .completeFileProtectionUnlessOpen])
  }

  private nonisolated static func importFile(_ file: WCSessionFile) throws -> UUID {
    let metadata = file.metadata ?? [:]
    let id = (metadata["recordingId"] as? String).flatMap(UUID.init(uuidString:)) ?? UUID()
    let startedAt = (metadata["startedAt"] as? TimeInterval).map(Date.init(timeIntervalSince1970:)) ?? Date()
    let durationSec = max(0, Int((metadata["duration"] as? TimeInterval ?? 0).rounded()))
    let botId = metadata["botId"] as? String
    let kind = (metadata["kind"] as? String) ?? "voice_note"
    let item = InboxItem(id: id, startedAt: startedAt, durationSec: durationSec, botId: botId, kind: kind)
    try InboxItem.ensureDirectory()
    if !FileManager.default.fileExists(atPath: item.audioURL.path) {
      try FileManager.default.copyItem(at: file.fileURL, to: item.audioURL)
      try FileManager.default.setAttributes(
        [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
        ofItemAtPath: item.audioURL.path
      )
    }
    try JSONEncoder().encode(item).write(to: item.metadataURL, options: [.atomic, .completeFileProtectionUnlessOpen])
    return id
  }
}
#endif
