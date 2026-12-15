import BotroomCore
import BotroomDesign
import SwiftUI

enum AboutYouEditor: Identifiable {
  case add, edit(AboutYouEntry)
  var id: String { if case .edit(let entry) = self { entry.id } else { "add" } }
  var target: AboutYouTarget { if case .edit(let entry) = self { .entry(entry.id) } else { .add } }
}

struct AboutYouEntrySheet: View {
  let editor: AboutYouEditor
  let settings: AboutYouStore
  @State private var text: String
  @State private var category: String
  @FocusState private var focused: Bool
  @Environment(\.dismiss) private var dismiss

  init(editor: AboutYouEditor, settings: AboutYouStore) {
    self.editor = editor
    self.settings = settings
    let choices = settings.value?.categoryChoices ?? ["other"]
    let entry: AboutYouEntry? = if case .edit(let entry) = editor { entry } else { nil }
    let wanted = entry?.category ?? "other"
    _text = State(initialValue: entry?.text ?? "")
    _category = State(initialValue: choices.contains(wanted) ? wanted : choices.first ?? "other")
  }

  private var entry: AboutYouEntry? { if case .edit(let entry) = editor { entry } else { nil } }
  private var target: AboutYouTarget { editor.target }
  private var saving: Bool { settings.pending?.target == target }
  private var written: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("What should your bots know?", text: $text, prompt: Text("For example: I’m vegetarian").foregroundStyle(Palette.muted.opacity(0.7)), axis: .vertical)
            .labelsHidden()
            .lineLimit(1...8)
            .focused($focused)
            .onSubmit(save)
            .accessibilityLabel("What should your bots know?")
            .accessibilityIdentifier("settings.aboutYou.text")
          Picker("Category", selection: $category) {
            ForEach(settings.value?.categoryChoices ?? ["other"], id: \.self) { Text(AboutYouWords.label($0)).tag($0) }
          }
          .pickerStyle(.menu)
          .accessibilityIdentifier("settings.aboutYou.category")
        }
        .disabled(saving)
        if let error = settings.error(for: target) { Section { AboutYouProblem(message: error, settings: settings) } }
      }
      .formStyle(.grouped)
      .navigationTitle(entry == nil ? "Add something" : "Edit")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(Copy.cancel) { dismiss() }.disabled(saving)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "Saving…" : "Save", action: save)
            .disabled(!settings.canChange || written.isEmpty)
            .accessibilityIdentifier("settings.aboutYou.save")
        }
      }
    }
    .interactiveDismissDisabled(saving)
    #if os(macOS)
    .frame(width: 400, height: 230)
    #else
    .presentationDetents([.medium, .large])
    .presentationBackground(Palette.background)
    #endif
    .onAppear { focused = true }
    .onChange(of: text) { _, next in
      let fitted = ReplyText.prefix(next.replacingOccurrences(of: "\n", with: " "), settings.value?.textLimit ?? 300)
      if fitted != next { text = fitted }
    }
  }

  private func save() {
    guard settings.canChange, !written.isEmpty else { return }
    let change: AboutYouChange = entry.map { .edit($0, text: written, category: category) } ?? .add(text: written, category: category)
    Task { if await settings.set(change) { dismiss() } }
  }
}
