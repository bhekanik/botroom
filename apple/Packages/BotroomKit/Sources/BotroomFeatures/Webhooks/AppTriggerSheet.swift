import BotroomCore
import BotroomDesign
import SwiftUI

struct AppTriggerSheet: View {
  let name: String
  let store: BotWebhooksStore
  @State private var selectedId = ""
  @State private var label = ""
  @State private var prompt = ""
  @State private var configValues: [String: String] = [:]
  @State private var debounceSeconds = 0
  @State private var saving = false
  @State private var copiedUrl = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  private var catalog: [ComposioTriggerOption] {
    store.value?.availableAppTriggers ?? []
  }

  private var selected: ComposioTriggerOption? {
    catalog.first { $0.id == selectedId } ?? catalog.first
  }

  private var trimmedPrompt: String {
    prompt.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private var ready: Bool {
    guard let selected, !trimmedPrompt.isEmpty else { return false }
    for field in selected.configFields where field.isRequired {
      let val = (configValues[field.key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if val.isEmpty { return false }
    }
    return true
  }

  var body: some View {
    ProfileFormSheet(
      title: "Add connected app trigger",
      description: "Subscribes to events from Gmail, Calendar, GitHub, Slack, Linear, or Notion through Composio and wakes \(name) under unattended guardrails.",
      confirm: "Enable app trigger",
      busy: saving ? "Enabling…" : nil,
      ready: ready,
      problem: problem,
      identifier: "appTrigger.save",
      height: 580,
      run: save
    ) {
      VStack(alignment: .leading, spacing: 16) {
        if let value = store.value, !value.isComposioWebhookConfigured,
           let url = value.composioWebhookUrl, !url.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            HStack {
              Text("Composio webhook endpoint")
                .font(Typography.caption.weight(.semibold))
                .foregroundStyle(Palette.foreground)
              Spacer(minLength: 8)
              ProfileAction(copiedUrl ? "Copied" : "Copy URL", identifier: "appTrigger.copyUrl") {
                copyToPasteboard(url)
                Haptics.play(.tap)
                copiedUrl = true
              }
            }
            Text("Set this URL in Composio and configure BOTROOM_COMPOSIO_WEBHOOK_SECRET on the server.")
              .font(Typography.caption)
              .foregroundStyle(Palette.muted)
            Text(url)
              .font(.system(.caption, design: .monospaced))
              .foregroundStyle(Palette.foreground)
              .textSelection(.enabled)
          }
          .padding(12)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
          .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
        }

        if catalog.isEmpty {
          Text("No ready app connections found. Connect Gmail, GitHub, Calendar, Slack, Linear, or Notion in Settings → Tools → App connections first.")
            .font(Typography.meta)
            .foregroundStyle(Palette.muted)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
            .accessibilityIdentifier("appTrigger.empty")
        } else {
          ProfileField(label: "Connected app event") {
            ProfilePicker(
              label: "Connected app event",
              options: catalog.map { ($0.id, $0.displayLabel) },
              selection: Binding(
                get: { selected?.id ?? "" },
                set: { nextId in
                  selectedId = nextId
                  if let next = catalog.first(where: { $0.id == nextId }) {
                    label = next.label
                  }
                  configValues = [:]
                }
              ),
              identifier: "appTrigger.event"
            )
          }

          if let selected {
            Text(selected.description)
              .font(Typography.caption)
              .foregroundStyle(Palette.muted)
          }

          ProfileField(label: "Trigger name") {
            TextField(
              "Trigger name",
              text: $label,
              prompt: Text(selected?.label ?? "Urgent Gmail alerts").foregroundStyle(Palette.muted)
            )
            .panelInput()
            .accessibilityIdentifier("appTrigger.label")
          }

          if let selected {
            ForEach(selected.configFields) { field in
              ProfileField(label: field.label) {
                TextField(
                  field.label,
                  text: Binding(
                    get: { configValues[field.key] ?? "" },
                    set: { configValues[field.key] = $0 }
                  ),
                  prompt: Text(field.placeholder).foregroundStyle(Palette.muted)
                )
                .panelInput()
                .accessibilityIdentifier("appTrigger.config.\(field.key)")
              }
            }
          }

          ProfileField(label: "Instruction when triggered") {
            TextField(
              "Instruction",
              text: $prompt,
              prompt: Text("What should \(name) do when this event arrives?").foregroundStyle(Palette.muted),
              axis: .vertical
            )
            .lineLimit(3...6)
            .panelInput()
            .accessibilityIdentifier("appTrigger.prompt")
          }

          ProfileField(
            label: "Debounce window",
            hint: "Combines rapid events for the same email thread or issue into one wake."
          ) {
            Stepper(value: $debounceSeconds, in: 0...300, step: 10) {
              Text("\(debounceSeconds) seconds")
                .font(Typography.body)
                .monospacedDigit()
            }
            .accessibilityIdentifier("appTrigger.debounce")
          }
        }
      }
    }
    .task {
      if store.value == nil || !store.fresh { await store.refresh() }
      if selectedId.isEmpty, let first = catalog.first {
        selectedId = first.id
        if label.isEmpty { label = first.label }
      }
    }
  }

  private func save() {
    guard let selected else {
      problem = "Connect Gmail or another app in Settings → Tools → App connections first."
      return
    }
    let cleanPrompt = trimmedPrompt
    guard !cleanPrompt.isEmpty else {
      problem = "Enter an instruction for what \(name) should do when this event arrives."
      return
    }
    var config: [String: String] = [:]
    for field in selected.configFields {
      let val = (configValues[field.key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if field.isRequired, val.isEmpty {
        problem = "Enter \(field.label)."
        return
      }
      if !val.isEmpty { config[field.key] = val }
    }
    let cleanLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
    let input = AppTriggerCreateInput(
      label: cleanLabel.isEmpty ? selected.label : cleanLabel,
      prompt: cleanPrompt,
      connectionId: selected.connectionId,
      slug: selected.slug,
      config: config,
      debounceSeconds: debounceSeconds
    )
    saving = true
    problem = nil
    Task {
      let result = await store.createAppTrigger(input)
      saving = false
      switch result {
      case .success:
        Haptics.play(.success)
        dismiss()
      case .failed(let message):
        problem = message
      case .dropped:
        break
      }
    }
  }
}
