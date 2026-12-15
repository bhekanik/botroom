import BotroomCore
import BotroomDesign
import SwiftUI

struct MentionsView: View {
  let name: String
  let formerName: String
  let store: BotProfileStore
  @State private var skipped: Set<String> = []
  @Environment(\.dismiss) private var dismiss

  private var mentions: [BotMention] { store.renamed?.mentions ?? [] }
  private var chosen: [BotMention] { mentions.filter { $0.editable && !skipped.contains($0.id) } }

  var body: some View {
    NavigationStack {
      Form {
        ProfileRows {
          Section {
            Text("These still say \(Text(formerName).foregroundStyle(Palette.foreground)). Review each change to \(Text(name).foregroundStyle(Palette.foreground)); nothing changes until you update.")
              .font(Typography.meta).foregroundStyle(Palette.muted)
            if let problem = store.problem(for: .mentions) { ProfileProblemText(problem) }
            if mentions.isEmpty { Text("Nothing else says \(formerName) any more.").font(Typography.meta).foregroundStyle(Palette.muted) }
          }
          ForEach(mentions) { mention in
            Section { row(mention) }
          }
          Section {} footer: {
            Text("Knowledge notes and past conversations stay as they are. They’re history, and messages to \(formerName) still reach \(name).")
              .font(Typography.meta).foregroundStyle(Palette.muted)
          }
        }
      }
      .profileSheet("Update mentions")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Not now") { dismiss() }.disabled(store.loadingMentions) }
        ToolbarItem(placement: Self.updatePlacement) {
          Button {
            Task { if await store.applyMentions(chosen) == .done { dismiss() } }
          } label: { ActionLabel(store.loadingMentions ? "Updating…" : label) }
          .disabled(store.loadingMentions || chosen.isEmpty || !store.canChange)
          .accessibilityIdentifier("mentions.update")
        }
      }
    }
    .profileSheetSize()
    .interactiveDismissDisabled(store.loadingMentions)
    .task { await store.reloadMentions() }
  }

  #if os(iOS)
  private static let updatePlacement = ToolbarItemPlacement.bottomBar
  #else
  private static let updatePlacement = ToolbarItemPlacement.confirmationAction
  #endif

  private var label: String { chosen.count == 1 ? "Update 1 mention" : "Update \(chosen.count) mentions" }

  @ViewBuilder private func row(_ mention: BotMention) -> some View {
    let on = mention.editable && !skipped.contains(mention.id)
    if mention.editable {
      Toggle(isOn: Binding(get: { !skipped.contains(mention.id) }, set: { on in if on { skipped.remove(mention.id) } else { skipped.insert(mention.id) } })) {
        heading(mention, detail: mention.count == 1 ? "1 mention" : "\(mention.count) mentions")
      }
      .disabled(store.loadingMentions)
      .accessibilityLabel("Update \(mention.label)")
      .accessibilityIdentifier("mentions.item.\(mention.id)")
    } else {
      heading(mention, detail: mention.reason ?? "")
    }
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(mention.lines.enumerated()), id: \.offset) { _, line in
        VStack(alignment: .leading, spacing: 4) {
          words("Now", line.before, name: formerName, muted: true)
          if mention.editable { words("After", line.after, name: name, muted: false) }
        }
      }
    }
    .opacity(on ? 1 : 0.6)
  }

  private func heading(_ mention: BotMention, detail: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(mention.label).font(Typography.body)
      Text(detail).font(Typography.meta).foregroundStyle(Palette.muted)
    }
  }

  private func words(_ label: String, _ text: String, name: String, muted: Bool) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(label).font(Typography.caption).foregroundStyle(Palette.muted).frame(width: 44, alignment: .leading)
      Text(Self.marked(text, name: name)).font(Typography.meta).foregroundStyle(muted ? Palette.muted : Palette.foreground)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private static func marked(_ text: String, name: String) -> AttributedString {
    BotMention.marks(text, name: name).reduce(into: AttributedString()) { whole, part in
      var piece = AttributedString(part.text)
      if part.marked { piece.inlinePresentationIntent = .stronglyEmphasized; piece.backgroundColor = Palette.accent }
      whole += piece
    }
  }
}
