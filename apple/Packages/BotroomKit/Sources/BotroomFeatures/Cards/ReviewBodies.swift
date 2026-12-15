import BotroomCore
import BotroomDesign
import SwiftUI

struct ReviewBodyView: View {
  let ask: ReviewAsk
  let deadline: Date?
  let zone: TimeZone
  @ScaledMetric private var limit = CardLayout.bodyMaxHeight

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(ask.help).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      CardDisclosure(label: "Show exact action") {
        VStack(alignment: .leading, spacing: 8) {
          BodyBox {
            MeasuredScroll(limit: limit, fades: true) {
              Text(ask.exact).font(Typography.mono).foregroundStyle(Palette.foreground)
                .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
            }
            .accessibilityIdentifier("card.exact")
          }
          Text("Valid until \(CardDeadline.words(deadline, zone: zone))").font(Typography.caption).foregroundStyle(Palette.muted)
        }
      }
    }
  }
}

struct SheetBodyView: View {
  let ask: SheetAsk
  let deadline: Date?
  let zone: TimeZone
  @ScaledMetric private var limit = CardLayout.bodyMaxHeight
  @ScaledMetric private var cellWidth: CGFloat = 92
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !ask.changes.isEmpty {
        BodyBox {
          VStack(alignment: .leading, spacing: 8) {
            if !typeSize.isAccessibilitySize {
              row(Text("Cell"), Text("New value")).font(Typography.caption).foregroundStyle(Palette.muted).accessibilityHidden(true)
              Divider().overlay(Palette.border)
            }
            MeasuredScroll(limit: limit, fades: true) {
              VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(ask.changes.enumerated()), id: \.offset) { index, change in
                  if index > 0 { Divider().overlay(Palette.border) }
                  row(Text(change.cell).foregroundStyle(Palette.muted), value(change.after))
                    .font(Typography.meta).monospacedDigit()
                    .accessibilityElement(children: .combine)
                }
              }
              .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityIdentifier("card.sheet.changes")
          }
        }
      }
      if let more = ask.moreWords { Text(more).font(Typography.meta).foregroundStyle(Palette.muted) }
      Text(ask.route).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      Text("Valid until \(CardDeadline.words(deadline, zone: zone)). Nothing is written unless you approve it.")
        .font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
    }
  }

  @ViewBuilder private func row(_ cell: Text, _ value: Text) -> some View {
    if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 2) {
        cell
        value
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        cell.fixedSize(horizontal: false, vertical: true).frame(width: cellWidth, alignment: .leading)
        value.fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }

  private func value(_ text: String) -> Text {
    text.isEmpty ? Text("empty").italic().foregroundStyle(Palette.muted) : Text(text).foregroundStyle(Palette.foreground)
  }
}

enum CardDeadline {
  static func words(_ deadline: Date?, zone: TimeZone, locale: Locale = .current) -> String {
    guard let deadline else { return "the task ends" }
    return deadline.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale, timeZone: zone))
  }
}
