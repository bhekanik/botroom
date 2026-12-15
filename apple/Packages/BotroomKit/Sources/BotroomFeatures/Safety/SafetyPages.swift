import BotroomCore
import BotroomDesign
import SwiftUI

enum SafetyDay {
  static func long(_ date: Date) -> String { date.formatted(.dateTime.day().month(.abbreviated).year()) }
  static func short(_ date: Date) -> String { date.formatted(.dateTime.day().month(.abbreviated)) }
  static func time(_ date: Date?) -> String { date.map { $0.formatted(.dateTime.day().month(.abbreviated).hour().minute()) } ?? "—" }
}

struct SafetyProblem: View {
  let message: String
  let busy: Bool
  var words = "Check again"
  var identifier = "safety.problem"
  let again: () -> Void

  var body: some View {
    Text(message).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(identifier)
    Button(words, action: again).disabled(busy).accessibilityIdentifier("\(identifier).retry")
  }
}

struct SafetyRow<Trailing: View>: View {
  let title: String
  var help: String?
  var note: String?
  var problem: String?
  @ViewBuilder let trailing: () -> Trailing
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
    layout {
      VStack(alignment: .leading, spacing: 3) {
        Text(title).foregroundStyle(Palette.foreground)
        if let help { Text(help).font(.footnote).foregroundStyle(Palette.muted) }
        if let note { Text(note).font(.footnote).foregroundStyle(Palette.muted) }
        if let problem { Text(problem).font(.footnote).foregroundStyle(Palette.destructive).accessibilityIdentifier("safety.row.problem") }
      }
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      trailing()
    }
    .padding(.vertical, 2)
  }
}

extension SafetyRow where Trailing == EmptyView {
  init(title: String, help: String? = nil, note: String? = nil, problem: String? = nil) {
    self.init(title: title, help: help, note: note, problem: problem) { EmptyView() }
  }
}

struct RowAction: View {
  let words: String
  var destructive = false
  var label: String?
  let identifier: String
  let run: () -> Void

  var body: some View {
    Button(action: run) {
      Text(words).font(Typography.meta.weight(.medium)).foregroundStyle(destructive ? Palette.destructive : Palette.primary)
        .frame(minHeight: CardLayout.isPhone ? 44 : 24).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label ?? words)
    .accessibilityIdentifier(identifier)
  }
}

struct WebRow: View {
  let title: String
  var help: String?
  let url: URL
  let identifier: String

  var body: some View {
    Link(destination: url) {
      HStack {
        VStack(alignment: .leading, spacing: 2) {
          Text(title).foregroundStyle(Palette.foreground)
          if let help { Text(help).font(.footnote).foregroundStyle(Palette.muted) }
        }
        Spacer()
        OpensWeb()
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .opensTheWeb()
    .accessibilityHint("Opens Botroom on the web")
    .accessibilityIdentifier(identifier)
  }
}

struct SafetyField: View {
  let label: String
  @Binding var text: String
  let placeholder: String
  var mono = false
  let identifier: String

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(.footnote).foregroundStyle(Palette.muted).accessibilityHidden(true)
      TextField(label, text: $text, prompt: Text(placeholder).foregroundStyle(Palette.muted.opacity(0.7)))
        .labelsHidden()
        .modifier(CardField())
        .fontDesign(mono ? .monospaced : .default)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
  }
}
