import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct SaveMemorySheet: View {
  let message: TranscriptMessage
  let context: MessageActionContext
  @State private var title: String
  @State private var note: String
  @State private var problem: String?
  @State private var duplicate = false
  @Environment(\.dynamicTypeSize) private var typeSize
  @ReducedMotion private var reduced
  @AccessibilityFocusState private var readingProblem: Bool
  @Environment(\.dismiss) private var dismiss

  init(message: TranscriptMessage, context: MessageActionContext) {
    self.message = message
    self.context = context
    _title = State(initialValue: ReplyText.prefix(ReplyText.memoryTitle(message.text), ReplyText.memoryTitleLimit))
    _note = State(initialValue: ReplyText.prefix(message.text, ReplyText.memoryBodyLimit))
  }

  private var saving: Bool { context.saves.savingMemory }
  private var complete: Bool { ![title, note].contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }

  var body: some View {
    NavigationStack {
      ScrollViewReader { scroll in
        ScrollView { fields }
          .onChange(of: problem) { _, message in
            guard message != nil else { return }
            withAnimation(reduced ? nil : TactileMotion.snappy) {
              scroll.scrollTo("problem", anchor: .bottom)
            }
            readingProblem = true
          }
      }
      .background(Palette.background)
      .navigationTitle(typeSize.isAccessibilitySize ? "Memory" : "Save as memory")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.large)
      .scrollDismissesKeyboard(.interactively)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "Saving…" : "Save memory", action: save)
            .disabled(saving || !complete)
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityIdentifier("message.memory.save")
        }
      }
    }
    .interactiveDismissDisabled(saving)
    #if os(macOS)
    .frame(width: 520, height: 480)
    #endif
    .onChange(of: title) { _, next in
      let line = ReplyText.prefix(next.replacingOccurrences(of: "\n", with: " "), ReplyText.memoryTitleLimit)
      if line != next { title = line }
    }
    .onChange(of: note) { _, next in
      let fitted = ReplyText.prefix(next, ReplyText.memoryBodyLimit)
      if fitted != next { note = fitted }
    }
  }

  private var fields: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("A private note for \(context.bot.name). It is remembered only where the people who can see this chat are present.")
        .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      VStack(alignment: .leading, spacing: 6) {
        Text("Title").font(Typography.meta.weight(.medium)).accessibilityHidden(true)
        TextField("Title", text: $title, axis: .vertical)
          .textFieldStyle(.plain).font(Typography.body).foregroundStyle(Palette.foreground)
          .padding(12)
          .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
          .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 1))
          .accessibilityIdentifier("message.memory.title")
      }
      VStack(alignment: .leading, spacing: 6) {
        Text("Note").font(Typography.meta.weight(.medium)).accessibilityHidden(true)
        MessageTextEditor(text: $note, label: "Note", identifier: "message.memory.note", font: Typography.body)
          .frame(height: 220)
        if note.utf16.count >= ReplyText.memoryBodyLimit {
          Text("Only the first \(ReplyText.memoryBodyLimit.formatted()) characters fit in a note.")
            .font(Typography.caption).foregroundStyle(Palette.muted)
        }
      }
      if let problem {
        VStack(alignment: .leading, spacing: 6) {
          Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("message.memory.problem")
            .accessibilityFocused($readingProblem)
          if duplicate {
            Button("Open Memory") {
              dismiss()
              context.desk.opening = .memory
            }
            .buttonStyle(.plain)
            .font(Typography.meta.weight(.medium))
            .foregroundStyle(Palette.primary)
            .frame(minHeight: CardLayout.isPhone ? 44 : 28, alignment: .leading)
            .accessibilityIdentifier("message.memory.open")
          }
        }
        .id("problem")
        .transition(reduced ? .opacity : .offset(y: -6).combined(with: .opacity))
      }
    }
    .disabled(saving)
    .animation(TactileMotion.change(reduced: reduced), value: problem)
    .padding(16)
  }

  private func save() {
    problem = nil
    duplicate = false
    Task {
      switch await context.saves.saveMemory(message, title: title, body: note) {
      case .saved:
        dismiss()
        context.remembered()
      case .alreadyRemembered(let words):
        problem = words
        duplicate = true
      case .libraryFull(let words), .failed(let words):
        problem = words
      case .dropped: break
      }
    }
  }
}
