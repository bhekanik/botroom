import BotroomCore
import BotroomDesign
import SwiftUI

struct NerdViewSetting: View {
  let settings: ViewSettingsStore

  private var statusLine: String {
    if settings.pending != nil { return "Saving…" }
    if settings.busy && settings.confirmed == nil { return "Reading your settings…" }
    if settings.confirmed == nil { return "Your account setting is unavailable." }
    return "Show a work summary before each reply. Your other devices use this setting too."
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Toggle(isOn: Binding(get: { settings.selected }, set: { value in Task { await settings.set(value) } })) {
        SettingsRowLabel(
          title: "Nerd view",
          subtitle: statusLine,
          systemImage: "terminal.fill",
          color: .gray
        )
      }
      .disabled(!settings.canChange)
      .accessibilityIdentifier("settings.nerdView")
      if let error = settings.error {
        Text(error)
          .font(Typography.caption)
          .foregroundStyle(Palette.destructive)
          .accessibilityIdentifier("settings.nerdError")
        Button(settings.recoveryTitle) { Task { await settings.recover() } }
          .disabled(settings.busy)
          .accessibilityIdentifier("settings.nerdRetry")
      }
    }
  }
}
