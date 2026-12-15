import BotroomCore
import BotroomDesign
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

struct EmojiReactionPicker: View {
  let target: MessageReference
  let store: MessageInteractionStore
  let writable: Bool
  let close: () -> Void
  @State private var choice = ""
  #if os(macOS)
  @FocusState private var focused: Bool
  #endif

  private var valid: Bool { ReactionEmojiInput.isSingleEmoji(choice) }
  private var enabled: Bool { writable && !store.busy && store.pending == nil && store.messages[target] != nil }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text("React to message").font(.headline)
        Spacer()
        Button("Cancel", action: close).buttonStyle(.plain).foregroundStyle(Palette.muted)
          .frame(minHeight: 44)
      }
      #if os(iOS)
      EmojiKeyboardField(text: $choice).frame(height: 44).disabled(!enabled)
      #else
      HStack(spacing: 12) {
        TextField("Emoji", text: $choice)
          .font(.title2).textFieldStyle(.plain).focused($focused)
          .frame(height: 44).disabled(!enabled).accessibilityIdentifier("reaction.emoji")
        Button("Emoji & Symbols", systemImage: "face.smiling") {
          focused = true
          Task { @MainActor in
            await Task.yield()
            NSApp.orderFrontCharacterPalette(nil)
          }
        }
        .disabled(!enabled)
      }
      #endif
      if store.busy {
        Text("Saving reaction…").font(.caption).foregroundStyle(Palette.muted)
      }
      if !choice.isEmpty && !valid {
        Text("Choose one emoji.").font(.caption).foregroundStyle(Palette.muted)
      }
      if let error = store.error {
        Text(error).font(.caption).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true)
      }
      if store.pending != nil && !store.busy {
        HStack(spacing: 12) {
          Button("Try again") { Task { await store.retry(); finishIfConfirmed() } }.disabled(!writable)
          Button("Discard") { Task { await store.discardPending(); if store.pending == nil { close() } } }
            .foregroundStyle(Palette.muted)
        }
      }
    }
    .padding(12).background(Palette.background)
    #if os(iOS)
    .frame(width: 280)
    #else
    .frame(width: 360).fixedSize(horizontal: false, vertical: true)
    .task { focused = true }
    #endif
    .onChange(of: choice) { _, emoji in
      guard enabled, ReactionEmojiInput.isSingleEmoji(emoji) else { return }
      let mine = store.messages[target]?.reactions.first(where: \.mine)?.emoji
      Task { await store.choose(mine == emoji ? nil : emoji, for: target); finishIfConfirmed() }
    }
  }

  private func finishIfConfirmed() {
    if store.error == nil && store.pending == nil { close() }
  }
}

nonisolated enum ReactionEmojiInput {
  static func isSingleEmoji(_ text: String) -> Bool {
    guard text.count == 1, text.utf16.count <= 32 else { return false }
    return text.unicodeScalars.contains { $0.properties.isEmojiPresentation }
      || (text.unicodeScalars.contains { $0.properties.isEmoji } && text.unicodeScalars.contains { $0.value == 0xFE0F || $0.value == 0x20E3 })
  }
}

#if os(iOS)
private struct EmojiKeyboardField: UIViewRepresentable {
  @Binding var text: String
  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeUIView(context: Context) -> EmojiTextField {
    let field = EmojiTextField()
    field.textAlignment = .center
    field.font = .preferredFont(forTextStyle: .title2)
    field.adjustsFontForContentSizeCategory = true
    field.placeholder = "Emoji"
    field.accessibilityLabel = "Emoji"
    field.accessibilityIdentifier = "reaction.emoji"
    field.autocorrectionType = .no
    field.spellCheckingType = .no
    field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
    return field
  }

  func updateUIView(_ field: EmojiTextField, context: Context) {
    context.coordinator.owner = self
    field.isEnabled = context.environment.isEnabled
    if field.text != text { field.text = text }
  }

  final class Coordinator: NSObject {
    var owner: EmojiKeyboardField
    init(_ owner: EmojiKeyboardField) { self.owner = owner }
    @objc func changed(_ field: UITextField) { owner.text = field.text ?? "" }
  }
}

private final class EmojiTextField: UITextField {
  private var focusedOnce = false
  override var textInputContextIdentifier: String? { "message-reaction" }
  override var textInputMode: UITextInputMode? {
    UITextInputMode.activeInputModes.first { $0.primaryLanguage == "emoji" } ?? super.textInputMode
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil && !focusedOnce { focusedOnce = true; becomeFirstResponder() }
  }
}
#endif
