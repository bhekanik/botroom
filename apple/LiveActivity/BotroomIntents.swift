import AppIntents
import Foundation
import SwiftUI
import WidgetKit

@MainActor
public enum BotroomIntentBridge {
  public static var onOpenVoice: (@MainActor () -> Void)?
  public static var onCallBot: (@MainActor (_ botId: String?) -> Void)?
  public static var onRecordMeeting: (@MainActor () -> Void)?
  public static var onSendMessage: (@MainActor (_ item: SharedDropItem) async -> String?)?
  public static var onToggleCallMute: (@MainActor () -> Void)?
  public static var onEndActiveCall: (@MainActor () -> Void)?
  public static var onStopMeetingRecording: (@MainActor () -> Void)?
  public static var pendingVoice = false
  public static var pendingCallBotId: String?? = nil
  public static var pendingRecordMeeting = false
}

public nonisolated struct BotEntity: AppEntity, Identifiable, Hashable, Sendable {
  public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Bot")
  public static let defaultQuery = BotEntityQuery()

  public let id: String
  public let name: String
  public let statusLabel: String?
  public let needsYou: Bool
  public let pinned: Bool

  public init(id: String, name: String, statusLabel: String? = nil, needsYou: Bool = false, pinned: Bool = false) {
    self.id = id
    self.name = name
    self.statusLabel = statusLabel
    self.needsYou = needsYou
    self.pinned = pinned
  }

  public init(_ summary: SharedBotSummary) {
    id = summary.id
    name = summary.name
    statusLabel = summary.statusLabel ?? summary.preview
    needsYou = summary.needsYou
    pinned = summary.pinned
  }

  public var displayRepresentation: DisplayRepresentation {
    let subtitleText: String? = needsYou ? "Needs you" : statusLabel
    if let subtitleText, !subtitleText.isEmpty {
      return DisplayRepresentation(
        title: "\(name)",
        subtitle: "\(subtitleText)",
        image: .init(systemName: needsYou ? "hand.raised.fill" : "bubble.left.fill")
      )
    }
    return DisplayRepresentation(
      title: "\(name)",
      image: .init(systemName: "bubble.left.fill")
    )
  }
}

public nonisolated struct BotEntityQuery: EntityStringQuery, Sendable {
  public init() {}

  public func entities(for identifiers: [BotEntity.ID]) async throws -> [BotEntity] {
    let wanted = Set(identifiers)
    return Self.sortedBots().filter { wanted.contains($0.id) }.map(BotEntity.init)
  }

  public func entities(matching string: String) async throws -> [BotEntity] {
    let needle = string.trimmingCharacters(in: .whitespacesAndNewlines)
    let all = Self.sortedBots()
    guard !needle.isEmpty else { return all.map(BotEntity.init) }
    return all.filter { $0.name.localizedCaseInsensitiveContains(needle) }.map(BotEntity.init)
  }

  public func suggestedEntities() async throws -> [BotEntity] {
    Self.sortedBots().map(BotEntity.init)
  }

  private static func sortedBots() -> [SharedBotSummary] {
    BotroomSharedSnapshot.load().bots.sorted { a, b in
      if a.needsYou != b.needsYou { return a.needsYou }
      if a.pinned != b.pinned { return a.pinned }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
  }
}

struct OpenVoiceModeIntent: AppIntent {
  static let title: LocalizedStringResource = "Talk to Botroom"
  static let description = IntentDescription("Opens Botroom in hands-free voice mode with your assistant.")
  static let openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let handler = BotroomIntentBridge.onOpenVoice {
      handler()
    } else {
      BotroomIntentBridge.pendingVoice = true
    }
    return .result()
  }
}

struct CallBotIntent: AppIntent {
  static let title: LocalizedStringResource = "Call a Bot"
  static let description = IntentDescription("Starts a live voice call with a bot in Botroom.")
  static let openAppWhenRun = true

  @Parameter(title: "Bot")
  var bot: BotEntity?

  init() {}

  init(bot: BotEntity?) {
    self.bot = bot
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    let target = bot?.id
    if let handler = BotroomIntentBridge.onCallBot {
      handler(target)
    } else {
      BotroomIntentBridge.pendingCallBotId = .some(target)
    }
    return .result()
  }
}

struct RecordMeetingIntent: AppIntent {
  static let title: LocalizedStringResource = "Record a Meeting"
  static let description = IntentDescription("Opens Botroom meeting capture to record audio and extract action items.")
  static let openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let handler = BotroomIntentBridge.onRecordMeeting {
      handler()
    } else {
      BotroomIntentBridge.pendingRecordMeeting = true
    }
    return .result()
  }
}

struct SendToBotIntent: AppIntent {
  static let title: LocalizedStringResource = "Send Message to a Bot"
  static let description = IntentDescription("Sends a message directly to a Botroom bot without opening the app.")
  static let openAppWhenRun = false

  @Parameter(title: "Message")
  var message: String

  @Parameter(title: "Bot")
  var bot: BotEntity?

  init() {
    message = ""
  }

  init(message: String, bot: BotEntity? = nil) {
    self.message = message
    self.bot = bot
  }

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView {
    let cleanText = message.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanText.isEmpty else {
      return .result(
        value: "Nothing to send.",
        dialog: "Provide a message to send.",
        view: SendConfirmationSnippetView(botName: bot?.name ?? "Botroom", message: "No message provided.", delivered: false)
      )
    }
    let snapshot = BotroomSharedSnapshot.load()
    let matched: SharedBotSummary?
    if let bot {
      matched = snapshot.bots.first { $0.id == bot.id }
    } else {
      matched = snapshot.bots.first(where: \.pinned) ?? snapshot.bots.first
    }
    guard snapshot.signedIn, let partition = snapshot.partition, let matched else {
      return .result(
        value: "Message not queued.",
        dialog: "Open Botroom and try again.",
        view: SendConfirmationSnippetView(botName: bot?.name ?? "Botroom", message: cleanText, delivered: false)
      )
    }
    let item = SharedDropItem(
      partition: partition, botId: matched.id, botName: matched.name, chatId: matched.chatId, text: cleanText
    )
    if let handler = BotroomIntentBridge.onSendMessage, let sentTo = await handler(item) {
      let reply = "Sent to \(sentTo)."
      return .result(
        value: reply,
        dialog: IntentDialog(stringLiteral: reply),
        view: SendConfirmationSnippetView(botName: sentTo, message: cleanText, delivered: true)
      )
    }
    guard SharedDropStore.enqueue(item) else {
      return .result(
        value: "Message not queued.",
        dialog: "Open Botroom and try again.",
        view: SendConfirmationSnippetView(botName: bot?.name ?? "Botroom", message: cleanText, delivered: false)
      )
    }
    let dest = matched.name
    let reply = "Queued for \(dest)."
    return .result(
      value: reply,
      dialog: IntentDialog(stringLiteral: reply),
      view: SendConfirmationSnippetView(botName: dest, message: cleanText, delivered: false)
    )
  }
}

struct CheckWaitingAsksIntent: AppIntent {
  static let title: LocalizedStringResource = "Check Who Needs Me"
  static let description = IntentDescription("Reads the bots waiting for your input in Botroom.")
  static let openAppWhenRun = false

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView {
    let snapshot = BotroomSharedSnapshot.load()
    guard !snapshot.waiting.isEmpty else {
      let empty = "No bots are waiting for you."
      return .result(
        value: empty,
        dialog: IntentDialog(stringLiteral: empty),
        view: WaitingAsksSnippetView(items: [])
      )
    }
    let items = Array(snapshot.waiting.prefix(3))
    let summary = items.map { "\($0.botName): \($0.body)" }.joined(separator: " ")
    return .result(
      value: summary,
      dialog: IntentDialog(stringLiteral: summary),
      view: WaitingAsksSnippetView(items: items)
    )
  }
}

struct RefreshWidgetsIntent: AppIntent {
  static let title: LocalizedStringResource = "Refresh Botroom Widgets"
  static let description = IntentDescription("Refreshes Botroom Home Screen and Desktop widgets.")
  static let openAppWhenRun = false

  func perform() async throws -> some IntentResult {
    WidgetCenter.shared.reloadAllTimelines()
    return .result()
  }
}

#if os(iOS)
struct ToggleCallMuteIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Mute or Unmute Call"
  static let description = IntentDescription("Toggles microphone mute for the active Botroom call.")

  @MainActor
  func perform() async throws -> some IntentResult {
    BotroomIntentBridge.onToggleCallMute?()
    return .result()
  }
}

struct EndActiveCallIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "End Botroom Call"
  static let description = IntentDescription("Ends the active Botroom voice call.")

  @MainActor
  func perform() async throws -> some IntentResult {
    BotroomIntentBridge.onEndActiveCall?()
    return .result()
  }
}

struct StopMeetingRecordingIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Stop Meeting Recording"
  static let description = IntentDescription("Stops the current Botroom meeting recording.")

  @MainActor
  func perform() async throws -> some IntentResult {
    BotroomIntentBridge.onStopMeetingRecording?()
    return .result()
  }
}
#endif

struct BotroomFocusFilter: SetFocusFilterIntent {
  static let title: LocalizedStringResource = "Filter Botroom Bots"
  static let description = IntentDescription("Choose which bots appear in widgets and waiting lists during this Focus.")

  @Parameter(title: "Urgent asks only", default: false)
  var urgentOnly: Bool

  @Parameter(title: "Allowed bots")
  var allowedBots: [BotEntity]?

  var displayRepresentation: DisplayRepresentation {
    let names = (allowedBots ?? []).map(\.name)
    if !names.isEmpty {
      return DisplayRepresentation(
        title: "Only \(names.joined(separator: ", "))",
        subtitle: urgentOnly ? "Urgent asks only" : "All updates from these bots"
      )
    }
    return DisplayRepresentation(
      title: urgentOnly ? "Urgent asks only" : "All bots",
      subtitle: "Botroom Focus Filter"
    )
  }

  func perform() async throws -> some IntentResult {
    let names = (allowedBots ?? []).map(\.name)
    BotroomFocusFilterState.save(BotroomFocusFilterState(urgentOnly: urgentOnly, allowedBotNames: names))
    WidgetCenter.shared.reloadAllTimelines()
    return .result()
  }
}

private struct SendConfirmationSnippetView: View {
  let botName: String
  let message: String
  let delivered: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 6) {
        Image(systemName: delivered ? "checkmark.circle.fill" : "clock.fill")
          .foregroundStyle(delivered ? .green : .orange)
        Text(delivered ? "Sent to \(botName)" : "Queued for \(botName)")
          .font(.headline)
      }
      Text(message)
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .lineLimit(3)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding()
  }
}

private struct WaitingAsksSnippetView: View {
  let items: [SharedWaitingItem]

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 6) {
        Image(systemName: items.isEmpty ? "checkmark.circle.fill" : "hand.raised.fill")
          .foregroundStyle(items.isEmpty ? .green : .orange)
        Text(items.isEmpty ? "All caught up" : "\(items.count) waiting for you")
          .font(.headline)
      }
      if items.isEmpty {
        Text("No bots need your input right now.")
          .font(.subheadline)
          .foregroundStyle(.secondary)
      } else {
        ForEach(items) { item in
          VStack(alignment: .leading, spacing: 2) {
            Text(item.botName)
              .font(.subheadline.weight(.semibold))
            Text(item.body)
              .font(.caption)
              .foregroundStyle(.secondary)
              .lineLimit(2)
          }
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding()
  }
}

struct BotroomShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: OpenVoiceModeIntent(),
      phrases: [
        "Talk to \(.applicationName)",
        "Open voice mode in \(.applicationName)",
      ],
      shortTitle: "Talk to Botroom",
      systemImageName: "mic.fill"
    )
    AppShortcut(
      intent: CallBotIntent(),
      phrases: [
        "Call a bot in \(.applicationName)",
        "Call \(\.$bot) in \(.applicationName)",
      ],
      shortTitle: "Call Botroom",
      systemImageName: "phone.fill"
    )
    AppShortcut(
      intent: RecordMeetingIntent(),
      phrases: [
        "Record a meeting in \(.applicationName)",
        "Take meeting notes in \(.applicationName)",
      ],
      shortTitle: "Record Meeting",
      systemImageName: "waveform"
    )
    AppShortcut(
      intent: SendToBotIntent(),
      phrases: [
        "Send a message in \(.applicationName)",
        "Message \(\.$bot) in \(.applicationName)",
      ],
      shortTitle: "Message a Bot",
      systemImageName: "paperplane.fill"
    )
    AppShortcut(
      intent: CheckWaitingAsksIntent(),
      phrases: [
        "Check who needs me in \(.applicationName)",
        "What is waiting in \(.applicationName)",
      ],
      shortTitle: "Who Needs Me",
      systemImageName: "hand.raised.fill"
    )
  }
}
