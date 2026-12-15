import BotroomCore
import SwiftUI

struct AutoReadSetting: View {
  let settings: VoicePreferencesStore
  let value: VoicePreferences

  var body: some View {
    Toggle(isOn: Binding(get: { value.autoRead }, set: { on in Task { await settings.set(.autoRead(on)) } })) {
      Text("Read replies aloud automatically")
      Text("A new reply is read as it arrives in the chat you have open. Off unless you turn it on.")
    }
    .disabled(!settings.canChange)
    .accessibilityIdentifier("settings.voice.autoRead")
  }
}
