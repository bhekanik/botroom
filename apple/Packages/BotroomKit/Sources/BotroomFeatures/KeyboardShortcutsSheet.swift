#if os(macOS)
import BotroomDesign
import SwiftUI

struct ShortcutItem: Identifiable {
  let label: String
  let keys: [String]
  var when: String? = nil
  var joiner = "or"
  var id: String { label }
}

struct ShortcutGroup: Identifiable {
  let title: String
  let shortcuts: [ShortcutItem]
  var id: String { title }

  static let all: [ShortcutGroup] = [
    ShortcutGroup(title: "Essentials", shortcuts: [
      ShortcutItem(label: "Quick message from anywhere", keys: ["⌃⌥Space"]),
      ShortcutItem(label: "Search and commands", keys: ["⌘K", "⇧⌘F"]),
      ShortcutItem(label: "Find in the open bot", keys: ["⌘F"]),
      ShortcutItem(label: "Keyboard shortcuts", keys: ["⌘/"]),
      ShortcutItem(label: "New bot", keys: ["⌘N"]),
      ShortcutItem(label: "Settings", keys: ["⌘,"]),
      ShortcutItem(label: "Botroom window", keys: ["⌘0"]),
      ShortcutItem(label: "Close the topmost layer", keys: ["Esc"]),
    ]),
    ShortcutGroup(title: "Chat", shortcuts: [
      ShortcutItem(label: "Send", keys: ["↵"], when: "in the message box"),
      ShortcutItem(label: "New line", keys: ["⇧↵"], when: "in the message box"),
      ShortcutItem(label: "Dictate", keys: ["⌘D"], when: "hold to talk, or press once for hands-free"),
      ShortcutItem(label: "Voice mode", keys: ["⇧⌘D"]),
      ShortcutItem(label: "Read latest reply aloud", keys: ["⇧⌘R"]),
      ShortcutItem(label: "Cancel dictation", keys: ["Esc"], when: "while Botroom listens"),
      ShortcutItem(label: "Bigger or smaller text", keys: ["⌘+", "⌘−"]),
    ]),
    ShortcutGroup(title: "Panels", shortcuts: [
      ShortcutItem(label: "Bot panel", keys: ["⇧⌘I"]),
    ]),
    ShortcutGroup(title: "Lists", shortcuts: [
      ShortcutItem(label: "Go to a bot in the list", keys: ["⌘1", "⌘9"], joiner: "–"),
      ShortcutItem(label: "Previous or next bot", keys: ["⌥↑", "⌥↓"]),
    ]),
    ShortcutGroup(title: "Cards", shortcuts: [
      ShortcutItem(label: "Save the answer", keys: ["⌘↵"], when: "in a question’s answer box"),
    ]),
  ]
}

struct KeyboardShortcutsSheet: View {
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text("⌘ is Command. Shortcuts made of a single character never fire while you type.")
            .font(.footnote).foregroundStyle(Palette.muted)
        }
        ForEach(ShortcutGroup.all) { group in
          Section(group.title) {
            ForEach(group.shortcuts) { shortcut in
              LabeledContent {
                keys(shortcut)
              } label: {
                VStack(alignment: .leading, spacing: 2) {
                  Text(shortcut.label).foregroundStyle(Palette.foreground)
                  if let when = shortcut.when { Text(when).font(.footnote).foregroundStyle(Palette.muted) }
                }
              }
              .accessibilityElement(children: .combine)
            }
          }
        }
      }
      .formStyle(.grouped)
      .navigationTitle("Keyboard shortcuts")
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("shortcuts.close") } }
    }
    .frame(minWidth: 460, idealWidth: 500, minHeight: 520, idealHeight: 640)
    .accessibilityIdentifier("shortcuts.sheet")
  }

  private func keys(_ shortcut: ShortcutItem) -> some View {
    HStack(spacing: 6) {
      ForEach(Array(shortcut.keys.enumerated()), id: \.offset) { index, key in
        if index > 0 { Text(shortcut.joiner).font(.footnote).foregroundStyle(Palette.muted) }
        Text(key)
          .font(.system(.body, design: .rounded).monospacedDigit())
          .padding(.horizontal, 6).padding(.vertical, 2)
          .background(Palette.accent, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
          .overlay { RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(Palette.border, lineWidth: 1) }
      }
    }
  }
}

struct ShortcutsCommand {
  let open: () -> Void
}

private enum ShortcutsCommandKey: FocusedValueKey { typealias Value = ShortcutsCommand }

extension FocusedValues {
  var shortcutsCommand: ShortcutsCommand? {
    get { self[ShortcutsCommandKey.self] }
    set { self[ShortcutsCommandKey.self] = newValue }
  }
}
#endif
