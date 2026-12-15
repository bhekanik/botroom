import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct DictationButton: View {
  let store: DictationStore
  let draft: DictationDraft
  @GestureState private var held = false
  @ReducedMotion private var reduceMotion

  private var recording: Bool { store.phase == .recording }
  private var kept: Bool { store.keepsRecording(for: draft.botId) }
  private var enabled: Bool { recording || store.canStart(draft.botId) }

  var body: some View {
    Image(systemName: recording ? "mic.fill" : "mic")
      .font(.system(size: 17, weight: .medium))
      .foregroundStyle(recording ? Palette.destructive : enabled ? Palette.muted : Palette.muted.opacity(0.45))
      .frame(width: 36, height: 36)
      .background { if recording { Circle().fill(Palette.destructive.opacity(0.15)) } }
      .impactRing(trigger: recording, color: Palette.destructive, cornerRadius: 18, hitstopMs: 40)
      .tactileHover(in: Circle(), opacity: recording ? 0 : 0.78)
      .frame(width: 44, height: 44)
      .scaleEffect(held && !reduceMotion ? 0.88 : 1)
      .opacity(held ? 0.72 : 1)
      .animation(reduceMotion ? nil : TactileMotion.press, value: held)
      #if os(iOS)
      .contentShape(Rectangle().inset(by: -6))
      #else
      .contentShape(Rectangle())
      #endif
      .gesture(DragGesture(minimumDistance: 0).updating($held) { _, held, _ in held = true })
      .onChange(of: held) { _, held in
        if held {
          Haptics.play(.soft)
          store.press(draft)
        } else {
          store.release()
        }
      }
      .onChange(of: store.phase) { old, next in
        if next == .recording && old != .recording { Haptics.play(.detent) }
        else if old == .recording && next != .recording { Haptics.play(.soft) }
      }
      .help(help)
      .accessibilityElement()
      .accessibilityAddTraits(recording ? [.isButton, .isSelected] : .isButton)
      .accessibilityLabel(label)
      .accessibilityHint(kept ? "Retry or discard the kept recording first." : "")
      .accessibilityAction {
        Haptics.play(.soft)
        store.toggle(draft)
      }
      .accessibilityIdentifier("composer.dictate")
      .disabled(!enabled && !held)
  }

  private var label: String {
    switch store.phase {
    case .recording: "Stop and transcribe"
    case .transcribing, .keeping: "Transcribing"
    case .starting, .asking: "Waiting for the microphone"
    case .idle: "Dictate"
    }
  }

  private var help: String {
    if kept { return "Retry or discard the kept recording first." }
    #if os(macOS)
    return recording ? "Tap to stop · Esc cancels" : "Dictate a message (⌘D, hold to talk)"
    #else
    return recording ? "Tap to stop" : "Dictate a message"
    #endif
  }
}
