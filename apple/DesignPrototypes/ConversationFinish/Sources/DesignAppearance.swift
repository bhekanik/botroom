import BotroomDesign
import SwiftUI

struct DesignAppearance: View {
  @State private var nerd = PreviewOptions.value("--nerd-view") == "on"
  @State private var appearance = "system"
  @State private var reduced = false
  @State private var saving = false
  @State private var problem: String?
  private let loading = PreviewOptions.value("--settings-state") == "loading"

  var body: some View {
    NavigationStack {
      Form {
        Section("Account") {
          LabeledContent("Name", value: "Alex Morgan")
          LabeledContent("Email", value: "design@example.com")
        }
        Section("Appearance") {
          Picker("Appearance", selection: $appearance) {
            Text("Follow system").tag("system")
            Text("Light").tag("light")
            Text("Dark").tag("dark")
          }
          Toggle("Reduce motion", isOn: $reduced)
          VStack(alignment: .leading, spacing: 8) {
            Toggle("Nerd view", isOn: Binding(get: { nerd }, set: save))
              .disabled(saving || loading)
              .accessibilityIdentifier("design.nerdView")
            ZStack(alignment: .topLeading) {
              Text("Show a work summary before each reply. Your other devices use this setting too.")
                .opacity(loading || saving ? 0 : 1).accessibilityHidden(loading || saving)
              if loading || saving { Text(loading ? "Reading your settings…" : "Saving…") }
            }
            .font(.footnote).foregroundStyle(Palette.muted)
            if let problem {
              Text(problem).font(.footnote).foregroundStyle(Palette.destructive)
              Button("Try again") { save(!nerd) }.disabled(saving).accessibilityIdentifier("design.nerdRetry")
            }
          }
        }
        Section {
          NavigationLink("Preview the conversation") {
            DesignConversation(bot: DesignBot.samples[0], nerdView: nerd)
              .navigationTitle("ButlerBot")
              #if os(iOS)
              .navigationBarTitleDisplayMode(.inline)
              .toolbar { ToolbarItem(placement: .principal) { DesignRoom.identity(DesignBot.samples[0]) } }
              #endif
          }
        }
      }
      .formStyle(.grouped)
      .navigationTitle("Settings")
    }
    #if os(macOS)
    .frame(width: 460, height: 420)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    #endif
    .background(Palette.background)
  }

  private func save(_ value: Bool) {
    let before = nerd
    nerd = value
    saving = true
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(500))
      if PreviewOptions.value("--settings-state") == "failed" {
        nerd = before
        problem = "Could not save Nerd view. Try again."
      }
      saving = false
    }
  }
}
