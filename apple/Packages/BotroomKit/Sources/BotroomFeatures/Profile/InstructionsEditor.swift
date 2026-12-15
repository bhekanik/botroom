import BotroomCore
import BotroomDesign
import SwiftUI

struct InstructionsEditor: View {
  let name: String
  let store: BotProfileStore
  let opened: BotProfileSnapshot
  @State private var text: String
  @State private var saving = false
  @State private var confirmDiscard = false
  @FocusState private var focused: Bool
  @Environment(\.dismiss) private var dismiss

  init(name: String, store: BotProfileStore, opened: BotProfileSnapshot) {
    self.name = name
    self.store = store
    self.opened = opened
    _text = State(initialValue: opened.bot?.instructions ?? "")
  }

  private var next: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var start: String { (opened.bot?.instructions ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
  private var changed: Bool { next != start }

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 10) {
        Text("What \(name) does and how. It reads this before every task.").font(Typography.meta).foregroundStyle(Palette.muted)
        if !opened.mine, let bot = opened.bot { Text(ownerOnlyLine(bot)).font(Typography.meta).foregroundStyle(Palette.muted) }
        if let problem = store.problem(for: .instructions) { ProfileProblemText(problem) }
        if opened.mine { editor } else { reading }
      }
      .padding(20)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .background(Palette.background)
      .navigationTitle("Instructions")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(opened.mine ? Copy.cancel : Copy.done) { if changed { confirmDiscard = true } else { dismiss() } }
            .disabled(saving)
            .confirmationDialog("Discard your changes?", isPresented: $confirmDiscard, titleVisibility: .visible) {
              Button("Discard changes", role: .destructive) { dismiss() }
              Button("Keep editing", role: .cancel) {}
            }
        }
        if opened.mine {
          ToolbarItem(placement: .confirmationAction) {
            Button(action: save) { ActionLabel(saving ? "Saving…" : "Save") }.disabled(saving || next.isEmpty)
              .accessibilityIdentifier("instructions.save")
          }
        }
      }
    }
    .profileSheetSize()
    .interactiveDismissDisabled(saving || changed)
    .onAppear { store.clearProblem(.instructions) }
  }

  private var editor: some View {
    TextEditor(text: $text)
      .font(Typography.body)
      .scrollContentBackground(.hidden)
      .padding(10)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
      .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border))
      .focused($focused)
      .disabled(saving)
      .onChange(of: text) { _, now in if now.count > 16000 { text = String(now.prefix(16000)) } }
      .accessibilityLabel("Instructions")
      .accessibilityIdentifier("instructions.field")
  }

  private var reading: some View {
    ScrollView {
      Text(start.isEmpty ? "Not set" : start).font(Typography.body).textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private func save() {
    guard changed else { return dismiss() }
    saving = true
    Task {
      let outcome = await store.save(.instructions(next), opened: opened)
      saving = false
      if outcome == .done || outcome == .unchanged { dismiss() }
    }
  }
}
