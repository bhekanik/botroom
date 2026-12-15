import AppIntents
import SwiftUI
import WidgetKit

struct PinnedBotsEntry: TimelineEntry {
  let date: Date
  let bots: [SharedBotSummary]
  let signedIn: Bool
}

struct PinnedBotsProvider: TimelineProvider {
  func placeholder(in context: Context) -> PinnedBotsEntry {
    PinnedBotsEntry(
      date: Date(),
      bots: [
        SharedBotSummary(
          id: "pa",
          name: "PA",
          chatId: "c1",
          pinned: true,
          state: "idle",
          statusLabel: nil,
          preview: "Booked the 08:15 train.",
          needsYou: false,
          unreadCount: 0
        ),
        SharedBotSummary(
          id: "dev",
          name: "DevBot",
          chatId: "c2",
          pinned: true,
          state: "working",
          statusLabel: "Running test suite",
          preview: nil,
          needsYou: false,
          unreadCount: 0
        ),
      ],
      signedIn: true
    )
  }

  func getSnapshot(in context: Context, completion: @escaping (PinnedBotsEntry) -> Void) {
    completion(loadEntry())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<PinnedBotsEntry>) -> Void) {
    let entry = loadEntry()
    let refresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    completion(Timeline(entries: [entry], policy: .after(refresh)))
  }

  private func loadEntry() -> PinnedBotsEntry {
    let snapshot = BotroomSharedSnapshot.load()
    let filter = BotroomFocusFilterState.load()
    var list = snapshot.bots
    if !filter.allowedBotNames.isEmpty {
      let allowed = Set(filter.allowedBotNames.map { $0.lowercased() })
      list = list.filter { allowed.contains($0.name.lowercased()) }
    }
    list.sort { a, b in
      if a.needsYou != b.needsYou { return a.needsYou }
      if a.pinned != b.pinned { return a.pinned }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
    return PinnedBotsEntry(date: Date(), bots: list, signedIn: snapshot.signedIn)
  }
}

struct PinnedBotsWidget: Widget {
  static let kind = "xyz.planetaryescape.Botroom.widget.pinnedBots"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: PinnedBotsProvider()) { entry in
      PinnedBotsWidgetView(entry: entry)
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Bots")
    .description("Jump straight into your pinned bots and see their live status.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

private struct PinnedBotsWidgetView: View {
  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode
  @Environment(\.accessibilityDifferentiateWithoutColor) private var differentiateWithoutColor
  let entry: PinnedBotsEntry

  var body: some View {
    let limit = family == .systemLarge ? 5 : (family == .systemMedium ? 3 : 2)
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Label("Botroom", systemImage: "bubble.left.and.text.bubble.right")
          .font(.caption.weight(.semibold))
          .foregroundStyle(.secondary)
          .widgetAccentable()
        Spacer()
        if family != .systemSmall {
          Button(intent: RefreshWidgetsIntent()) {
            Image(systemName: "arrow.clockwise")
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.secondary)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Refresh bots")
        }
      }
      if entry.bots.isEmpty {
        Spacer(minLength: 0)
        Text(entry.signedIn ? "No bots yet" : "Open Botroom")
          .font(.subheadline.weight(.semibold))
        Text("Your pinned bots will appear here for one-tap access.")
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(2)
        Spacer(minLength: 0)
      } else {
        ForEach(entry.bots.prefix(limit)) { bot in
          Link(destination: url(for: bot)) {
            HStack(spacing: 8) {
              statusIndicator(for: bot)
              VStack(alignment: .leading, spacing: 1) {
                Text(bot.name)
                  .font(.caption.weight(.semibold))
                  .foregroundStyle(.primary)
                  .lineLimit(1)
                if let sub = subtitle(for: bot) {
                  Text(sub)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                }
              }
              Spacer(minLength: 0)
              if bot.unreadCount > 0 {
                Text("\(bot.unreadCount)")
                  .font(.caption2.weight(.bold).monospacedDigit())
                  .padding(.horizontal, 6)
                  .padding(.vertical, 2)
                  .background(
                    renderingMode == .fullColor ? Color.blue.opacity(0.16) : Color.primary.opacity(0.14),
                    in: Capsule()
                  )
                  .foregroundStyle(.blue)
                  .widgetAccentable()
              }
            }
          }
          .accessibilityElement(children: .combine)
          .accessibilityLabel(accessibilitySummary(for: bot))
        }
        Spacer(minLength: 0)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  @ViewBuilder
  private func statusIndicator(for bot: SharedBotSummary) -> some View {
    if differentiateWithoutColor || bot.needsYou || bot.state == "failed" {
      Image(systemName: statusSymbol(for: bot))
        .font(.caption2.weight(.semibold))
        .foregroundStyle(statusColor(for: bot))
        .widgetAccentable()
        .frame(width: 12)
        .accessibilityHidden(true)
    } else {
      Circle()
        .fill(statusColor(for: bot))
        .widgetAccentable()
        .frame(width: 8, height: 8)
        .accessibilityHidden(true)
    }
  }

  private func statusSymbol(for bot: SharedBotSummary) -> String {
    if bot.needsYou { return "hand.raised.fill" }
    if bot.state == "failed" { return "exclamationmark.triangle.fill" }
    if ["thinking", "working", "writing"].contains(bot.state) { return "ellipsis.circle.fill" }
    return "circle.fill"
  }

  private func accessibilitySummary(for bot: SharedBotSummary) -> String {
    var parts = [bot.name]
    if bot.needsYou { parts.append("needs you") }
    if let sub = subtitle(for: bot) { parts.append(sub) }
    if bot.unreadCount > 0 { parts.append("\(bot.unreadCount) unread") }
    return parts.joined(separator: ", ")
  }

  private func subtitle(for bot: SharedBotSummary) -> String? {
    if let label = bot.statusLabel, !label.isEmpty { return label }
    if let preview = bot.preview, !preview.isEmpty { return preview }
    return nil
  }

  private func statusColor(for bot: SharedBotSummary) -> Color {
    if bot.needsYou { return .orange }
    if ["thinking", "working", "writing"].contains(bot.state) { return .blue }
    if bot.state == "failed" { return .red }
    return .secondary.opacity(0.45)
  }

  private func url(for bot: SharedBotSummary) -> URL {
    let encodedBot = bot.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? bot.id
    if let chatId = bot.chatId, !chatId.isEmpty,
       let encodedChat = chatId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) {
      return URL(string: "botroom://chat/\(encodedBot)/\(encodedChat)") ?? URL(string: "botroom://home")!
    }
    return URL(string: "botroom://chat/\(encodedBot)") ?? URL(string: "botroom://home")!
  }
}
