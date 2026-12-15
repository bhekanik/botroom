import AppIntents
import SwiftUI
import WidgetKit

struct NeedsYouEntry: TimelineEntry {
  let date: Date
  let snapshot: BotroomSharedSnapshot
}

struct NeedsYouProvider: TimelineProvider {
  func placeholder(in context: Context) -> NeedsYouEntry {
    NeedsYouEntry(
      date: Date(),
      snapshot: BotroomSharedSnapshot(
        signedIn: true,
        attentionCount: 1,
        waiting: [
          SharedWaitingItem(
            id: "sample",
            botId: "pa",
            botName: "PA",
            chatId: "c1",
            cardId: "policy-1",
            body: "Send the Friday update to the team?",
            kind: "input",
            at: Date()
          ),
        ]
      )
    )
  }

  func getSnapshot(in context: Context, completion: @escaping (NeedsYouEntry) -> Void) {
    completion(NeedsYouEntry(date: Date(), snapshot: filteredSnapshot()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<NeedsYouEntry>) -> Void) {
    let entry = NeedsYouEntry(date: Date(), snapshot: filteredSnapshot())
    let refresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    completion(Timeline(entries: [entry], policy: .after(refresh)))
  }

  private func filteredSnapshot() -> BotroomSharedSnapshot {
    var snapshot = BotroomSharedSnapshot.load()
    let filter = BotroomFocusFilterState.load()
    var filtered = false
    if !filter.allowedBotNames.isEmpty {
      let allowed = Set(filter.allowedBotNames.map { $0.lowercased() })
      snapshot.waiting = snapshot.waiting.filter { allowed.contains($0.botName.lowercased()) }
      snapshot.bots = snapshot.bots.filter { allowed.contains($0.name.lowercased()) }
      filtered = true
    }
    if filter.urgentOnly {
      snapshot.waiting = snapshot.waiting.filter { $0.kind == "input" || $0.kind == "escalation" }
      filtered = true
    }
    if filtered {
      snapshot.attentionCount = snapshot.waiting.count
    }
    return snapshot
  }
}

struct NeedsYouWidget: Widget {
  static let kind = "xyz.planetaryescape.Botroom.widget.needsYou"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: NeedsYouProvider()) { entry in
      NeedsYouWidgetView(entry: entry)
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Needs You")
    .description("See which bots are waiting for you and jump straight to the ask.")
    .supportedFamilies(supportedFamilies)
  }

  private var supportedFamilies: [WidgetFamily] {
    #if os(iOS)
    return [.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline]
    #else
    return [.systemSmall, .systemMedium]
    #endif
  }
}

private struct NeedsYouWidgetView: View {
  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode
  @Environment(\.accessibilityDifferentiateWithoutColor) private var differentiateWithoutColor
  let entry: NeedsYouEntry

  var body: some View {
    switch family {
    #if os(iOS)
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 1) {
          Image(systemName: count > 0 ? "hand.raised.fill" : "checkmark.circle")
            .font(.footnote.weight(.semibold))
            .widgetAccentable()
            .accessibilityHidden(true)
          Text("\(count)")
            .font(.caption.weight(.bold).monospacedDigit())
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel(count == 0 ? "Botroom, all caught up" : "Botroom, \(count) waiting")
      .widgetURL(primaryURL)
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 2) {
        if let first = entry.snapshot.waiting.first {
          Text(first.botName)
            .font(.caption.weight(.semibold))
            .widgetAccentable()
            .lineLimit(1)
          Text(first.body)
            .font(.caption2)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        } else {
          Label("Botroom", systemImage: "checkmark.circle")
            .font(.caption.weight(.semibold))
            .widgetAccentable()
          Text("All caught up")
            .font(.caption2)
            .foregroundStyle(.secondary)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      .widgetURL(primaryURL)
    case .accessoryInline:
      if let first = entry.snapshot.waiting.first {
        Label("\(first.botName): \(first.body)", systemImage: "hand.raised.fill")
          .widgetURL(primaryURL)
      } else {
        Label("Botroom: All caught up", systemImage: "checkmark.circle")
          .widgetURL(primaryURL)
      }
    #endif
    case .systemMedium:
      mediumView
        .widgetURL(primaryURL)
    default:
      smallView
        .widgetURL(primaryURL)
    }
  }

  private var smallView: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Label("Needs you", systemImage: count > 0 ? "hand.raised.fill" : "checkmark.circle.fill")
          .font(.caption.weight(.semibold))
          .foregroundStyle(count > 0 ? .orange : .green)
          .widgetAccentable()
        Spacer()
        if count > 0 {
          Text("\(count)")
            .font(.caption.weight(.bold).monospacedDigit())
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(
              renderingMode == .fullColor ? Color.orange.opacity(0.18) : Color.primary.opacity(0.14),
              in: Capsule()
            )
            .foregroundStyle(.orange)
            .widgetAccentable()
        }
      }
      Spacer(minLength: 0)
      if let first = entry.snapshot.waiting.first {
        Text(first.botName)
          .font(.subheadline.weight(.semibold))
          .lineLimit(1)
        Text(first.body)
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(3)
      } else {
        Text(entry.snapshot.signedIn ? "All caught up" : "Open Botroom")
          .font(.subheadline.weight(.semibold))
        Text(entry.snapshot.signedIn ? "No bots are waiting right now." : "Sign in to see live updates.")
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(2)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .accessibilityElement(children: .combine)
  }

  private var mediumView: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Label("Needs you", systemImage: count > 0 ? "hand.raised.fill" : "checkmark.circle.fill")
          .font(.caption.weight(.semibold))
          .foregroundStyle(count > 0 ? .orange : .green)
          .widgetAccentable()
        Spacer()
        if count > 0 {
          Text("\(count) waiting")
            .font(.caption.weight(.semibold).monospacedDigit())
            .foregroundStyle(.orange)
            .widgetAccentable()
        }
        Button(intent: RefreshWidgetsIntent()) {
          Image(systemName: "arrow.clockwise")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.secondary)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Refresh waiting list")
      }
      if entry.snapshot.waiting.isEmpty {
        Spacer(minLength: 0)
        Text(entry.snapshot.signedIn ? "All caught up" : "Open Botroom to sign in")
          .font(.headline)
        Text("Your bots will appear here with the exact message when they need you.")
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(2)
        Spacer(minLength: 0)
      } else {
        ForEach(entry.snapshot.waiting.prefix(3)) { item in
          Link(destination: url(for: item)) {
            HStack(alignment: .top, spacing: 8) {
              statusMarker(for: item)
              VStack(alignment: .leading, spacing: 1) {
                Text(item.botName)
                  .font(.caption.weight(.semibold))
                  .foregroundStyle(.primary)
                  .lineLimit(1)
                Text(item.body)
                  .font(.caption)
                  .foregroundStyle(.secondary)
                  .lineLimit(1)
              }
              Spacer(minLength: 0)
            }
          }
          .accessibilityElement(children: .combine)
          .accessibilityLabel("\(item.botName), \(item.body)")
        }
        Spacer(minLength: 0)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  @ViewBuilder
  private func statusMarker(for item: SharedWaitingItem) -> some View {
    if differentiateWithoutColor || item.kind == "failure" || item.kind == "escalation" {
      Image(systemName: item.kind == "failure" ? "exclamationmark.triangle.fill" : "hand.raised.fill")
        .font(.caption2)
        .foregroundStyle(item.kind == "failure" ? .red : .orange)
        .widgetAccentable()
        .padding(.top, 2)
        .accessibilityHidden(true)
    } else {
      Circle()
        .fill(item.kind == "result" ? .blue : .orange)
        .widgetAccentable()
        .frame(width: 7, height: 7)
        .padding(.top, 5)
        .accessibilityHidden(true)
    }
  }

  private var count: Int {
    max(entry.snapshot.waiting.count, entry.snapshot.attentionCount)
  }

  private var primaryURL: URL {
    if let first = entry.snapshot.waiting.first {
      return url(for: first)
    }
    return URL(string: "botroom://home")!
  }

  private func url(for item: SharedWaitingItem) -> URL {
    let bot = item.botId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? item.botId
    let chat = item.chatId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? item.chatId
    if let cardId = item.cardId, !cardId.isEmpty,
       let encoded = cardId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
      return URL(string: "botroom://chat/\(bot)/\(chat)?card=\(encoded)") ?? URL(string: "botroom://home")!
    }
    return URL(string: "botroom://chat/\(bot)/\(chat)") ?? URL(string: "botroom://home")!
  }
}
