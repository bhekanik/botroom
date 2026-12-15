import BotroomCore
import BotroomDesign
import SwiftUI

struct EditMessageSheet: View {
  let message: TranscriptMessage
  let context: MessageActionContext
  @State private var text: String
  @State private var sending = false
  @State private var attempted = false
  @FocusState private var focused: Bool
  @Environment(\.dismiss) private var dismiss
  @Environment(\.conversationFont) private var conversationFont

  init(message: TranscriptMessage, context: MessageActionContext) {
    self.message = message
    self.context = context
    _text = State(initialValue: message.text)
  }

  private var retry: ReplyRetryStore { context.composer.replyRetry }
  private var unconfirmed: Bool { attempted && retry.isPending(message) }
  private var tooLong: Bool { text.utf16.count > ComposerStore.maxLength }
  private var changed: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text != message.text && !tooLong }

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 12) {
        MessageTextEditor(text: $text, label: "Edit your message", identifier: "message.edit.field", font: conversationFont)
          .focused($focused)
          .disabled(sending || unconfirmed)
        if let problem { Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).accessibilityIdentifier("message.edit.problem") }
      }
      .padding(16)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      .background(Palette.background)
      .navigationTitle("Edit message")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(sending) }
        ToolbarItem(placement: .confirmationAction) {
          Button(sending ? "Sending…" : unconfirmed ? Copy.check : Copy.send, action: send)
            .disabled(sending || !unconfirmed && (!changed || !retry.canReplace(message)))
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityIdentifier("message.edit.send")
        }
      }
    }
    .interactiveDismissDisabled(sending || text != message.text)
    #if os(macOS)
    .frame(width: 520, height: 320)
    #else
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    #endif
    .task { focused = true }
    .onDisappear { if attempted { retry.dismissRefusal() } }
    .onChange(of: retry.result) { _, _ in closeIfSent() }
    .onChange(of: retry.pending) { _, _ in closeIfSent() }
  }

  private var problem: String? {
    if tooLong { return Copy.messageTooLong }
    guard attempted, !sending else { return nil }
    if unconfirmed { return "Could not confirm your edit. Check to finish it." }
    if case .refused(let words) = retry.result { return words.isEmpty ? Copy.couldntSend : words }
    return nil
  }

  private func send() {
    guard !sending else { return }
    sending = true
    let checking = unconfirmed
    Task {
      attempted = true
      if checking { await retry.check() } else { await retry.edit(message, text: text) }
      sending = false
      closeIfSent()
      await context.room.read()
    }
  }

  private func closeIfSent() {
    if attempted, !sending, !retry.isPending(message), retry.result == .accepted { dismiss() }
  }
}

struct MessageTextEditor: View {
  @Binding var text: String
  let label: String
  let identifier: String
  let font: Font

  var body: some View {
    TextEditor(text: $text)
      .font(font)
      .foregroundStyle(Palette.foreground)
      .scrollContentBackground(.hidden)
      .padding(.horizontal, 8).padding(.vertical, 6)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 1))
      .accessibilityLabel(label)
      .accessibilityIdentifier(identifier)
  }
}
