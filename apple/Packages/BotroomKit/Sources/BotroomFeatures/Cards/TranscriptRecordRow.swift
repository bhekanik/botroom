import BotroomCore
import BotroomDesign
import SwiftUI

struct TranscriptRecordRow: View {
  let context: CardContext
  let id: String
  @Environment(\.dynamicTypeSize) private var typeSize

  private var store: TranscriptRecordStore { context.store.records }

  var body: some View {
    if let record = store.record(id) {
      let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
      layout {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Image(systemName: symbol(record)).font(.system(size: 13, weight: .medium)).frame(width: 18).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 4) {
            Text(words(record)).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("record.words")
              .environment(\.openURL, OpenURLAction { _ in
                context.openAboutYou?()
                return .handled
              })
            if let problem = store.problems[id] {
              Text(problem).foregroundStyle(store.uncertain.contains(id) ? Palette.muted : Palette.destructive)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("record.problem")
            }
          }
        }
        .padding(.top, CardLayout.isPhone ? 12 : 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        if store.uncertain.contains(id) {
          button(Copy.check, enabled: store.busy == nil && !store.held) { Task { await store.checkAgain(record) } }
        } else if let action = action(record) {
          button(action, enabled: store.canAct(on: record)) { Task { await store.act(on: record) } }
            .help(superseded(record) ? Self.supersededWords : "")
            .accessibilityHint(superseded(record) ? Self.supersededWords : "")
        }
      }
      .font(Typography.meta)
      .foregroundStyle(Palette.muted)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("record.\(id)")
    }
  }

  static let supersededWords = "This changed again since, so it can’t be undone here"

  private func superseded(_ record: TranscriptRecord) -> Bool {
    if case .preference(let row) = record { store.audit.isSuperseded(row) } else { false }
  }

  private func symbol(_ record: TranscriptRecord) -> String {
    switch record {
    case .aboutYou: "person.text.rectangle"
    case .preference: "slider.horizontal.3"
    }
  }

  private func action(_ record: TranscriptRecord) -> String? {
    switch record {
    case .aboutYou(let entry): entry.action
    case .preference: "Undo"
    }
  }

  private func words(_ record: TranscriptRecord) -> AttributedString {
    switch record {
    case .preference(let row):
      return AttributedString(store.audit.words(row, bot: context.bot.name, zone: context.zone))
    case .aboutYou(let entry):
      var line = AttributedString(entry.verb)
      line.foregroundColor = Palette.foreground
      if entry.removed, !entry.forgotten { line.strikethroughStyle = .single; line.foregroundColor = Palette.muted }
      line += AttributedString("\(entry.rest) · ")
      var link = AttributedString("About you")
      link.link = context.address.url("/?settings=about")
      link.underlineStyle = .single
      link.foregroundColor = Palette.foreground
      return line + link
    }
  }

  private func button(_ label: String, enabled: Bool, run: @escaping () -> Void) -> some View {
    Button(action: run) {
      Text(label).font(Typography.meta).foregroundStyle(Palette.foreground)
        .padding(.horizontal, 8)
        .frame(minHeight: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .opacity(enabled ? 1 : 0.5)
    .disabled(!enabled)
    .accessibilityIdentifier("record.action")
  }
}
