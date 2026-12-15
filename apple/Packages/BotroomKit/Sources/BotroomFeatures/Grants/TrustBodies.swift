import BotroomCore
import BotroomDesign
import SwiftUI

struct ExactReviewBody: View {
  let words: [String]
  let rows: [TrustRow]
  let exact: String
  let deadline: Date?
  let zone: TimeZone
  @ScaledMetric private var limit = CardLayout.bodyMaxHeight

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(words, id: \.self) { Text($0).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
      BodyBox { TrustRows(rows: rows) }
      CardDisclosure(label: "Show exact action") {
        BodyBox {
          MeasuredScroll(limit: limit, fades: true) {
            Text(exact).font(Typography.mono).foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
          }
          .accessibilityIdentifier("card.exact")
        }
      }
      Text("Valid until \(CardDeadline.words(deadline, zone: zone))").font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
    }
  }
}

struct NarrowBodyView: View {
  let ask: NarrowAsk
  @Binding var entry: String
  let busy: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(ask.words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      if ask.knownWorkspaces.count > 1 {
        workspacePicker
      } else {
        field("Computer folder", \.workspace, "card.narrow.workspace")
      }
      field("Folder", \.folder, "card.narrow.folder")
    }
    .disabled(busy)
  }

  private var workspacePicker: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Computer folder").font(Typography.caption).foregroundStyle(Palette.muted)
      Picker("Computer folder", selection: Binding(get: { NarrowEntry(entry: entry).workspace }, set: { value in
        var next = NarrowEntry(entry: entry)
        next.workspace = value
        entry = next.entry
      })) {
        ForEach(ask.knownWorkspaces, id: \.self) { workspace in
          Text(workspace).tag(workspace)
        }
      }
      .labelsHidden()
      .frame(maxWidth: .infinity, minHeight: CardLayout.isPhone ? 44 : 32, alignment: .leading)
      .padding(.horizontal, 10)
      .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.input, lineWidth: 1))
      .accessibilityLabel("Computer folder")
      .accessibilityIdentifier("card.narrow.workspace")
    }
  }

  private func field(_ label: String, _ path: WritableKeyPath<NarrowEntry, String>, _ identifier: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(Typography.caption).foregroundStyle(Palette.muted)
      TextField("", text: Binding(get: { NarrowEntry(entry: entry)[keyPath: path] }, set: { value in
        var next = NarrowEntry(entry: entry)
        next[keyPath: path] = value
        entry = next.entry
      }))
      .modifier(CardField())
      .accessibilityLabel(label)
      .accessibilityIdentifier(identifier)
    }
  }
}

struct CardField: ViewModifier {
  func body(content: Content) -> some View {
    content
      .textFieldStyle(.plain).font(Typography.meta).foregroundStyle(Palette.foreground)
      .autocorrectionDisabled()
      #if os(iOS)
      .textInputAutocapitalization(.never)
      #endif
      .padding(.horizontal, 10)
      .frame(minHeight: CardLayout.isPhone ? 44 : 32)
      .background(Palette.background, in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.input, lineWidth: 1))
  }
}
