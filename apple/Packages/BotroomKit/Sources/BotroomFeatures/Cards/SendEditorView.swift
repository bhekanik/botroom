import BotroomCore
import BotroomDesign
import SwiftUI

struct SendEditorView: View {
  @Binding var draft: SendDraft
  let ask: SendAsk

  private var check: SendDraft.Check { draft.check(against: ask) }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      VStack(alignment: .leading, spacing: 10) {
        row("To", text: $draft.to, field: .to, placeholder: "name@example.com")
        row("Cc", text: $draft.cc, field: .cc, placeholder: "Optional")
        row("Bcc", text: $draft.bcc, field: .bcc, placeholder: "Optional")
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text("From").font(Typography.caption).foregroundStyle(Palette.muted).frame(width: 52, alignment: .leading)
          Text(ask.from).font(Typography.meta).foregroundStyle(Palette.foreground)
        }
        row("Subject", text: $draft.subject, field: .subject, placeholder: "")
        Divider().overlay(Palette.border)
        TextField("Message", text: $draft.body, axis: .vertical)
          .textFieldStyle(.plain).font(Typography.meta).lineLimit(6...12)
          .accessibilityIdentifier("card.editBody")
        if let problem = check.errors[.body] { Text(problem).font(Typography.caption).foregroundStyle(Palette.destructive) }
      }
      .padding(12)
      .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border, lineWidth: 1))
      if check.changed, check.errors.isEmpty {
        Text("You edited this. It sends exactly as shown.").font(Typography.meta).foregroundStyle(Palette.muted)
      }
    }
  }

  private func row(_ name: String, text: Binding<String>, field: SendDraft.Field, placeholder: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text(name).font(Typography.caption).foregroundStyle(Palette.muted).frame(width: 52, alignment: .leading)
        TextField(placeholder, text: text)
          .textFieldStyle(.plain).font(Typography.meta).foregroundStyle(Palette.foreground)
          #if os(iOS)
          .textInputAutocapitalization(.never).keyboardType(field == .subject ? .default : .emailAddress)
          #endif
          .autocorrectionDisabled()
          .accessibilityIdentifier("card.edit.\(name.lowercased())")
      }
      if let problem = check.errors[field] {
        Text(problem).font(Typography.caption).foregroundStyle(Palette.destructive).padding(.leading, 60)
      }
    }
  }
}
