import BotroomCore
import BotroomDesign
import SwiftUI

struct WebhookSheet: View {
  let name: String
  let store: BotWebhooksStore
  let trigger: WebhookTrigger?

  @State private var label: String
  @State private var prompt: String
  @State private var authMode: WebhookAuthMode
  @State private var headerName: String
  @State private var debounceSeconds: Int
  @State private var trustedSource: Bool
  @State private var eventHeader: String
  @State private var eventValues: String
  @State private var jsonField: String
  @State private var jsonValues: String
  @State private var ignoreBotLoops: Bool
  @State private var showAdvanced = false
  @State private var saving = false
  @State private var deleting = false
  @State private var rotating = false
  @State private var confirmDelete = false
  @State private var problem: String?
  @State private var revealedSecret: String?
  @State private var createdTrigger: WebhookTrigger?
  @State private var copiedUrl = false
  @State private var copiedSecret = false
  @Environment(\.dismiss) private var dismiss

  init(name: String, store: BotWebhooksStore, trigger: WebhookTrigger?) {
    self.name = name
    self.store = store
    self.trigger = trigger
    _label = State(initialValue: trigger?.label ?? "")
    _prompt = State(initialValue: trigger?.prompt ?? "")
    _authMode = State(initialValue: trigger?.parsedAuthMode ?? .standardWebhooks)
    _headerName = State(initialValue: trigger?.headerName ?? "")
    _debounceSeconds = State(initialValue: trigger?.debounceSeconds ?? 0)
    _trustedSource = State(initialValue: trigger?.trustedSource ?? false)
    _eventHeader = State(initialValue: trigger?.filter?.eventHeader ?? "")
    _eventValues = State(initialValue: trigger?.filter?.eventValues?.joined(separator: ", ") ?? "")
    _jsonField = State(initialValue: trigger?.filter?.jsonField ?? "")
    _jsonValues = State(initialValue: trigger?.filter?.jsonValues?.joined(separator: ", ") ?? "")
    _ignoreBotLoops = State(initialValue: trigger?.filter?.ignoreBotLoops ?? true)
  }

  private var activeTrigger: WebhookTrigger? { createdTrigger ?? trigger }
  private var isAppTrigger: Bool { activeTrigger?.isAppTrigger == true }
  private var canEdit: Bool { activeTrigger?.runsAsYou ?? true }
  private var isCreateReveal: Bool { trigger == nil && createdTrigger != nil }

  private var ready: Bool {
    if isCreateReveal { return true }
    guard canEdit else { return false }
    let cleanLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
    if cleanLabel.isEmpty || cleanPrompt.isEmpty { return false }
    if !isAppTrigger, authMode.needsCustomHeader,
       headerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      return false
    }
    return true
  }

  var body: some View {
    ProfileFormSheet(
      title: isCreateReveal ? "Webhook created" : activeTrigger != nil ? "Event trigger" : "Add webhook trigger",
      description: sheetDescription,
      confirm: isCreateReveal ? "Done" : activeTrigger != nil ? "Save" : "Create webhook",
      busy: saving ? "Saving…" : deleting ? "Deleting…" : rotating ? "Rotating…" : nil,
      ready: ready,
      problem: problem,
      cancel: isCreateReveal ? "Close" : Copy.cancel,
      identifier: "webhook.save",
      height: 640,
      run: isCreateReveal ? { dismiss() } : save
    ) {
      VStack(alignment: .leading, spacing: 16) {
        if let active = activeTrigger {
          endpointCard(active)
        }
        if let secret = revealedSecret {
          secretCard(secret)
        }
        if !isCreateReveal {
          formFields.disabled(!canEdit)
          if let active = activeTrigger, active.runsAsYou {
            actionButtons(active)
          }
        }
      }
    }
    .confirmationDialog(
      "Delete “\(activeTrigger?.label ?? "trigger")”?",
      isPresented: $confirmDelete,
      titleVisibility: .visible
    ) {
      Button("Delete trigger", role: .destructive, action: deleteTrigger)
      Button(Copy.cancel, role: .cancel) {}
    } message: {
      Text(isAppTrigger
        ? "Removes this trigger from Botroom and deletes its remote Composio subscription."
        : "Removes this webhook trigger, its signing secret, and its delivery log.")
    }
  }

  private var sheetDescription: String {
    if isCreateReveal {
      return "Copy the signing secret now. Botroom stores it encrypted and will not show it again."
    }
    if isAppTrigger {
      return "Managed Composio event trigger. Runs under unattended guardrails unless marked as a trusted personal source."
    }
    return "Accepts signed HTTPS POST deliveries and wakes \(name). Untrusted by default so external payloads cannot run unapproved sends."
  }

  private func endpointCard(_ active: WebhookTrigger) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Endpoint URL")
          .font(Typography.caption.weight(.semibold))
          .foregroundStyle(Palette.muted)
        Spacer(minLength: 8)
        ProfileAction(copiedUrl ? "Copied" : "Copy URL", identifier: "webhook.copyUrl") {
          copyToPasteboard(active.url)
          Haptics.play(.tap)
          copiedUrl = true
        }
      }
      Text(active.url)
        .font(.system(.caption, design: .monospaced))
        .foregroundStyle(Palette.foreground)
        .textSelection(.enabled)
        .accessibilityIdentifier("webhook.url")
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
  }

  private func secretCard(_ secret: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Signing secret (shown once)")
          .font(Typography.caption.weight(.semibold))
          .foregroundStyle(Palette.primary)
        Spacer(minLength: 8)
        ProfileAction(copiedSecret ? "Copied" : "Copy secret", identifier: "webhook.copySecret") {
          copyToPasteboard(secret)
          Haptics.play(.tap)
          copiedSecret = true
        }
      }
      Text(secret)
        .font(.system(.caption, design: .monospaced))
        .foregroundStyle(Palette.foreground)
        .textSelection(.enabled)
        .accessibilityIdentifier("webhook.secret")
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.primary))
  }

  @ViewBuilder private var formFields: some View {
    ProfileField(label: "Name") {
      TextField("Name", text: $label, prompt: Text("GitHub releases").foregroundStyle(Palette.muted))
        .panelInput()
        .accessibilityIdentifier("webhook.label")
    }

    ProfileField(label: "Instruction when triggered") {
      TextField(
        "Instruction",
        text: $prompt,
        prompt: Text("What should \(name) do when an event arrives?").foregroundStyle(Palette.muted),
        axis: .vertical
      )
      .lineLimit(3...6)
      .panelInput()
      .accessibilityIdentifier("webhook.prompt")
    }

    if !isAppTrigger {
      ProfileField(label: "Signature verification") {
        ProfilePicker(
          label: "Signature verification",
          options: WebhookAuthMode.allCases.map { ($0, $0.label) },
          selection: $authMode,
          identifier: "webhook.authMode"
        )
      }
      if authMode.needsCustomHeader {
        ProfileField(label: "Header name", hint: "For example X-Webhook-Signature or X-Webhook-Token.") {
          TextField(
            "Header name",
            text: $headerName,
            prompt: Text(authMode == .sharedSecret ? "X-Webhook-Token" : "X-Webhook-Signature").foregroundStyle(Palette.muted)
          )
          .panelInput()
          .accessibilityIdentifier("webhook.headerName")
        }
      }
    }

    ProfileField(
      label: "Debounce window",
      hint: "Coalesces rapid bursts for the same thread, PR, or entity into one wake."
    ) {
      Stepper(value: $debounceSeconds, in: 0...300, step: 10) {
        Text("\(debounceSeconds) seconds")
          .font(Typography.body)
          .monospacedDigit()
      }
      .accessibilityIdentifier("webhook.debounce")
    }

    Toggle(isOn: $trustedSource) {
      VStack(alignment: .leading, spacing: 2) {
        Text("Trusted personal source")
          .font(Typography.body)
        Text("Grants normal scheduled-task permissions for private senders you control. External recipients and secret-tainted runs still require approval.")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
      }
    }
    .accessibilityIdentifier("webhook.trustedSource")

    DisclosureGroup("Filters and loop guard", isExpanded: $showAdvanced) {
      VStack(alignment: .leading, spacing: 12) {
        ProfileField(label: "Event header (optional)", hint: "For example X-GitHub-Event.") {
          TextField("Event header", text: $eventHeader, prompt: Text("X-GitHub-Event").foregroundStyle(Palette.muted))
            .panelInput()
        }
        ProfileField(label: "Allowed event values (comma-separated)") {
          TextField("Allowed values", text: $eventValues, prompt: Text("push, pull_request").foregroundStyle(Palette.muted))
            .panelInput()
        }
        ProfileField(label: "JSON field path (optional)", hint: "Dot path inside payload JSON, for example action or pull_request.merged.") {
          TextField("JSON field path", text: $jsonField, prompt: Text("action").foregroundStyle(Palette.muted))
            .panelInput()
        }
        ProfileField(label: "Allowed JSON values (comma-separated)") {
          TextField("Allowed values", text: $jsonValues, prompt: Text("opened, synchronize").foregroundStyle(Palette.muted))
            .panelInput()
        }
        Toggle("Ignore auto-submitted and bot-loop events", isOn: $ignoreBotLoops)
          .font(Typography.meta)
      }
      .padding(.top, 8)
    }
    .font(Typography.meta.weight(.medium))
  }

  private func actionButtons(_ active: WebhookTrigger) -> some View {
    VStack(spacing: 10) {
      if !active.isAppTrigger {
        Button(action: rotateSecret) {
          Text(rotating ? "Rotating…" : "Rotate signing secret")
            .font(Typography.body)
            .foregroundStyle(Palette.foreground)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(saving || deleting || rotating)
        .accessibilityIdentifier("webhook.rotateSecret")
      }

      Button(role: .destructive) { confirmDelete = true } label: {
        Text(deleting ? "Deleting…" : "Delete trigger")
          .font(Typography.body)
          .foregroundStyle(Palette.destructive)
          .frame(maxWidth: .infinity, minHeight: 44)
          .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
          .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border))
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .disabled(saving || deleting || rotating)
      .accessibilityIdentifier("webhook.delete")
    }
  }

  private func buildFilter() -> WebhookFilterSpec? {
    let eh = eventHeader.trimmingCharacters(in: .whitespacesAndNewlines)
    let ev = splitCsv(eventValues)
    let jf = jsonField.trimmingCharacters(in: .whitespacesAndNewlines)
    let jv = splitCsv(jsonValues)
    if eh.isEmpty, ev.isEmpty, jf.isEmpty, jv.isEmpty, ignoreBotLoops {
      return nil
    }
    return WebhookFilterSpec(
      eventHeader: eh.isEmpty ? nil : eh,
      eventValues: ev.isEmpty ? nil : ev,
      jsonField: jf.isEmpty ? nil : jf,
      jsonValues: jv.isEmpty ? nil : jv,
      ignoreBotLoops: ignoreBotLoops
    )
  }

  private func splitCsv(_ raw: String) -> [String] {
    raw.split(separator: ",")
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
  }

  private func save() {
    let cleanLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanHeader = headerName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanLabel.isEmpty, !cleanPrompt.isEmpty else {
      problem = "Enter both a trigger name and an instruction."
      return
    }
    saving = true
    problem = nil
    let filter = buildFilter()
    Task {
      if let existing = activeTrigger {
        let input = WebhookEditInput(
          label: cleanLabel,
          prompt: cleanPrompt,
          authMode: isAppTrigger ? nil : authMode,
          headerName: (!isAppTrigger && authMode.needsCustomHeader && !cleanHeader.isEmpty) ? cleanHeader : nil,
          filter: filter,
          clearFilter: filter == nil && existing.filter != nil,
          debounceSeconds: debounceSeconds,
          trustedSource: trustedSource,
          expectedRevision: existing.revision
        )
        let result = await store.editWebhook(existing, input: input)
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
      } else {
        let input = WebhookCreateInput(
          label: cleanLabel,
          prompt: cleanPrompt,
          authMode: authMode,
          headerName: (authMode.needsCustomHeader && !cleanHeader.isEmpty) ? cleanHeader : nil,
          filter: filter,
          debounceSeconds: debounceSeconds,
          trustedSource: trustedSource
        )
        let result = await store.createWebhook(input)
        saving = false
        switch result {
        case .success(let created):
          Haptics.play(.success)
          createdTrigger = created.webhook
          revealedSecret = created.secret
          if created.secret == nil { dismiss() }
        case .failed(let message):
          problem = message
        case .dropped:
          break
        }
      }
    }
  }

  private func rotateSecret() {
    guard let existing = activeTrigger else { return }
    rotating = true
    problem = nil
    copiedSecret = false
    Task {
      let result = await store.rotateSecret(existing)
      rotating = false
      switch result {
      case .success(let rotated):
        Haptics.play(.success)
        createdTrigger = rotated.webhook
        revealedSecret = rotated.secret
      case .failed(let message):
        problem = message
      case .dropped:
        break
      }
    }
  }

  private func deleteTrigger() {
    guard let existing = activeTrigger else { return }
    deleting = true
    problem = nil
    Task {
      let result = await store.deleteWebhook(existing)
      deleting = false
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
