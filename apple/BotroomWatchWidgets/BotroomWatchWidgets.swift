import SwiftUI
import WidgetKit

struct WatchComplicationEntry: TimelineEntry {
  let date: Date
  let snapshot: WatchWidgetSnapshot
}

struct WatchComplicationProvider: TimelineProvider {
  func placeholder(in context: Context) -> WatchComplicationEntry {
    WatchComplicationEntry(
      date: Date(),
      snapshot: WatchWidgetSnapshot(
        signedIn: true,
        needsYouCount: 1,
        selectedBotName: "PA",
        topWaitingBotName: "PA",
        topWaitingBody: "Approve the Friday update?"
      )
    )
  }

  func getSnapshot(in context: Context, completion: @escaping (WatchComplicationEntry) -> Void) {
    completion(WatchComplicationEntry(date: Date(), snapshot: WatchWidgetSnapshot.load()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<WatchComplicationEntry>) -> Void) {
    let entry = WatchComplicationEntry(date: Date(), snapshot: WatchWidgetSnapshot.load())
    let refresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    completion(Timeline(entries: [entry], policy: .after(refresh)))
  }
}

struct BotroomWatchComplication: Widget {
  static let kind = "xyz.planetaryescape.Botroom.watch.complication"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: WatchComplicationProvider()) { entry in
      WatchComplicationView(entry: entry)
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Botroom")
    .description("See who needs you and tap to dictate a request to a bot.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryRectangular, .accessoryInline])
  }
}

private struct WatchComplicationView: View {
  @Environment(\.widgetFamily) private var family
  let entry: WatchComplicationEntry

  private var dictateURL: URL {
    URL(string: "botroom-watch://dictate")!
  }

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 1) {
          Image(systemName: entry.snapshot.needsYouCount > 0 ? "hand.raised.fill" : "mic.fill")
            .font(.footnote.weight(.semibold))
            .widgetAccentable()
            .accessibilityHidden(true)
          if entry.snapshot.needsYouCount > 0 {
            Text("\(entry.snapshot.needsYouCount)")
              .font(.caption.weight(.bold).monospacedDigit())
          } else {
            Text("Ask")
              .font(.caption2.weight(.semibold))
          }
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel(entry.snapshot.needsYouCount > 0 ? "Botroom, \(entry.snapshot.needsYouCount) waiting" : "Dictate to \(entry.snapshot.selectedBotName)")
      .widgetURL(dictateURL)

    case .accessoryCorner:
      Image(systemName: entry.snapshot.needsYouCount > 0 ? "hand.raised.fill" : "mic.fill")
        .font(.title3.weight(.semibold))
        .widgetAccentable()
        .widgetLabel {
          if entry.snapshot.needsYouCount > 0 {
            Text("\(entry.snapshot.needsYouCount) waiting")
          } else {
            Text(entry.snapshot.selectedBotName)
          }
        }
        .widgetURL(dictateURL)

    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 2) {
        if let bot = entry.snapshot.topWaitingBotName, let body = entry.snapshot.topWaitingBody {
          Label(bot, systemImage: "hand.raised.fill")
            .font(.caption.weight(.semibold))
            .widgetAccentable()
            .lineLimit(1)
          Text(body)
            .font(.caption2)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        } else {
          Label("Dictate to \(entry.snapshot.selectedBotName)", systemImage: "mic.fill")
            .font(.caption.weight(.semibold))
            .widgetAccentable()
            .lineLimit(1)
          Text("Tap to speak a request")
            .font(.caption2)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      .widgetURL(dictateURL)

    case .accessoryInline:
      if let bot = entry.snapshot.topWaitingBotName, let body = entry.snapshot.topWaitingBody {
        Label("\(bot): \(body)", systemImage: "hand.raised.fill")
          .widgetURL(dictateURL)
      } else {
        Label("Ask \(entry.snapshot.selectedBotName)", systemImage: "mic.fill")
          .widgetURL(dictateURL)
      }

    @unknown default:
      Image(systemName: "mic.fill")
        .widgetURL(dictateURL)
    }
  }
}

@main
struct BotroomWatchWidgetsBundle: WidgetBundle {
  var body: some Widget {
    BotroomWatchComplication()
  }
}
