#if os(macOS)
import BotroomCore
import SwiftUI

struct VoiceModeCommand {
  let on: Bool
  let blocked: Bool
  let toggle: () -> Void
}

struct VoiceModeCommands: Commands {
  @FocusedValue(\.voiceModeCommand) private var command: VoiceModeCommand?

  var body: some Commands {
    CommandMenu("Conversation") {
      Button(command?.on == true ? VoiceModeCopy.stop : "Voice Mode") { command?.toggle() }
        .keyboardShortcut("d", modifiers: [.command, .shift])
        .disabled(command == nil || (command?.blocked == true && command?.on != true))
    }
  }
}

private enum VoiceModeCommandKey: FocusedValueKey { typealias Value = VoiceModeCommand }

extension FocusedValues {
  var voiceModeCommand: VoiceModeCommand? {
    get { self[VoiceModeCommandKey.self] }
    set { self[VoiceModeCommandKey.self] = newValue }
  }
}

extension View {
  func voiceModeCommand(_ store: VoiceModeStore, key: String?, dictation: DictationStore) -> some View {
    focusedSceneValue(\.voiceModeCommand, key.map { key in
      VoiceModeCommand(on: store.isOn(key), blocked: dictation.active) { store.toggle(key) }
    })
  }
}
#endif
