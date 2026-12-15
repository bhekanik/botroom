import BotroomCore
import BotroomDesign
import SwiftUI

struct ReadingNowSection: View {
  let name: String
  let value: MemorySnapshot
  @State private var showAll = false
  @State private var technical = false

  var body: some View {
    Section("What \(name) is reading now") {
      if let record = value.reading {
        line("Earlier messages", "\(name) reads a summary of them. They stay in the conversation, and \(name) can search and read them.")
        line("Summarised", record.covered(in: value.zone))
        if let kept = record.kept { line("Kept word for word", kept) }
        if let why = record.why { line("Why", why) }
        if record.degraded {
          VStack(alignment: .leading, spacing: 3) {
            Label("Some detail may be missing", systemImage: "exclamationmark.triangle").font(Typography.body).foregroundStyle(Palette.rosterInput)
            Text(ReadingRecord.lostDetail).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          }
          .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
        }
        if let summary = record.summary {
          VStack(alignment: .leading, spacing: 3) {
            Text("Summary").font(Typography.body)
            Text(summary).font(Typography.meta).foregroundStyle(Palette.muted).textSelection(.enabled)
              .lineLimit(record.longSummary && !showAll ? 3 : nil).fixedSize(horizontal: false, vertical: true)
            if record.longSummary {
              Button(showAll ? "Show less" : "Show all") { showAll.toggle() }
                .buttonStyle(.plain).font(Typography.meta).foregroundStyle(Palette.primary).frame(minHeight: 32)
                .accessibilityIdentifier("memory.summary.toggle")
            }
          }
        }
        DisclosedText(summary: "Technical details", text: record.technical(value.window), open: $technical)
      } else {
        Text("\(name) reads this whole conversation. Nothing has been summarised.").font(Typography.meta).foregroundStyle(Palette.muted)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private func line(_ title: String, _ words: String) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(title).font(Typography.body)
      Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}
