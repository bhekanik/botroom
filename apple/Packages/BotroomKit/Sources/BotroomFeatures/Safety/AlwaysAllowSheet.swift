import BotroomCore
import BotroomDesign
import SwiftUI

struct AlwaysAllowBinding: Equatable {
  let fingerprint: String
  let revision: Int
  let command: ExactCommand

  init?(_ card: DecisionCard) {
    guard let command = card.alwaysAllow else { return nil }
    if let deadline = card.deadline, deadline <= .now { return nil }
    fingerprint = card.fingerprint
    revision = card.revision
    self.command = command
  }
}

struct AlwaysAllowSheet: View {
  let command: ExactCommand
  let busy: Bool
  let held: Bool
  let notice: String?
  let allow: () -> Void
  @Environment(\.dismiss) private var dismiss

  private var title: String { "\(command.label(command.bot.name))?" }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          Text(title).font(Typography.name).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
          VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
              Text("Exactly this command").font(Typography.caption).foregroundStyle(Palette.muted)
              CommandBodyView(command: command.command, folder: nil)
            }
            TrustRows(rows: command.rows)
          }
          .padding(16)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
          .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border, lineWidth: 1))
          if held { Text("\(Copy.reconnecting) You can decide once Botroom is back.").font(Typography.meta).foregroundStyle(Palette.muted) }
          if let notice {
            Text(notice).font(Typography.meta).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("always.notice")
          }
          buttons
        }
        .padding(16)
      }
      .background(Palette.background)
    }
    .interactiveDismissDisabled(busy)
    #if os(macOS)
    .frame(width: 480, height: 380)
    #else
    .presentationDetents([.medium, .large])
    .presentationBackground(Palette.background)
    #endif
  }

  @ViewBuilder private var buttons: some View {
    let cancel = CardButton(label: Copy.cancel, kind: .secondary, dimmed: busy ? 0.4 : 1, identifier: "always.cancel") { dismiss() }
    let confirm = CardButton(label: busy ? "Saving…" : "Run and save rule", kind: .primary, dimmed: held ? 0.4 : busy ? 0.6 : 1, identifier: "always.confirm", action: allow)
    if CardLayout.isPhone { VStack(spacing: 8) { confirm; cancel } } else { HStack(spacing: 8) { Spacer(); cancel; confirm } }
  }
}
