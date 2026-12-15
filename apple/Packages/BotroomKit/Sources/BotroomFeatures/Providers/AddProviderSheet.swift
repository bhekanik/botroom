import BotroomCore
import BotroomDesign
import SwiftUI

struct AddProviderSheet: View {
  let store: CustomProvidersStore
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        Section {
          NavigationLink("Ollama on a computer") { AddProviderForm(preset: .ollama, store: store) { dismiss() } }
            .accessibilityIdentifier("settings.providers.ollama")
          NavigationLink("OpenAI-compatible") { AddProviderForm(preset: .compatible, store: store) { dismiss() } }
            .accessibilityIdentifier("settings.providers.compatible")
        } header: {
          Text("What do you want to add?")
        } footer: {
          ModelsFootnote(lines: [.init(text: "Ollama runs models on a computer you control. Any other service that speaks the OpenAI chat format is an OpenAI-compatible provider.")])
        }
      }
      .formStyle(.grouped)
      .navigationTitle("Add provider")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(store.page.pending == CustomProvidersStore.Key.create) } }
    }
    .interactiveDismissDisabled(store.page.pending == CustomProvidersStore.Key.create)
    .onDisappear { store.page.forget(CustomProvidersStore.Key.create) }
    .onChange(of: store.page.landedLate) { _, key in if key == CustomProvidersStore.Key.create { dismiss() } }
    #if os(macOS)
    .frame(width: 440, height: 520)
    #else
    .presentationBackground(Palette.background)
    #endif
  }
}

private struct AddProviderForm: View {
  let store: CustomProvidersStore
  let done: () -> Void
  @State private var draft: CustomProviderDraft
  @State private var entry = SecretEntry()
  @State private var advanced = false
  @State private var guide = false
  @State private var result: CustomProvidersStore.TestResult?

  init(preset: CustomProviderDraft.Preset, store: CustomProvidersStore, done: @escaping () -> Void) {
    self.store = store
    self.done = done
    _draft = State(initialValue: CustomProviderDraft(preset))
  }

  private var page: ServicePage<CustomProviders> { store.page }
  private var ollama: Bool { draft.preset == .ollama }
  private var saving: Bool { page.pending == CustomProvidersStore.Key.create }
  private var problem: String? {
    if let error = page.error(for: CustomProvidersStore.Key.create) { return error }
    if case .failed(let message) = result { return message }
    return nil
  }
  private var ready: Bool { draft.isReady(hasKey: !entry.isBlank("key")) && !saving && !store.testing }

  var body: some View {
    Form {
      Section {
        ServiceTextField(label: "Name", text: $draft.name, placeholder: ollama ? "Ollama" : "Home gateway", limit: 40, id: "name")
        ServiceTextField(label: ollama ? "Address of the computer running Ollama" : "Base URL", text: $draft.address,
                         placeholder: ollama ? "https://ollama.example.com" : "https://ai.example.com/v1", id: "address")
        if !ollama { ServiceKeyField(label: "API key", entry: entry) }
        if problem?.contains("by hand") == true || !draft.models.isEmpty {
          ServiceTextField(label: "Model ids", text: $draft.models, placeholder: "model-one, model-two", limit: 2000, mono: true, id: "models")
        }
      }
      .disabled(saving || store.testing)
      Section {
        DisclosureGroup("Advanced", isExpanded: $advanced) {
          if !ollama {
            ServiceTextField(label: "Model filter (optional)", text: $draft.filter, hint: CustomProvidersStore.filterHelp, limit: 2000, mono: true, id: "filter")
          }
          ServiceTextField(label: "Reach it through an IP address (optional)", text: $draft.reachVia,
                           hint: "Connects to this address instead of looking the name up, such as a private network address. The certificate is still checked against the address above.",
                           limit: 64, mono: true, id: "via")
        }
        if ollama { ollamaGuide }
      }
      Section {
        if case .reached(let words) = result { Text(words).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
        ServiceProblem(message: problem)
        if problem == ServicePage<CustomProviders>.unconfirmed {
          Button("Check again") { Task { await page.refresh() } }.disabled(page.busy)
        }
        ServiceActions {
          Button(store.testing ? "Testing…" : "Test connection", action: test).disabled(!ready).accessibilityIdentifier("settings.providers.test")
          Button(saving ? "Saving…" : "Save provider", action: save).disabled(!ready || !page.canChange).accessibilityIdentifier("settings.providers.save")
        }
      } footer: {
        ModelsFootnote(lines: [.init(text: "Botroom reads the model list\(ollama ? "" : " with your key"), then saves the provider. Nothing is saved if the test fails."),
                               .init(text: ollama ? "A bot on an Ollama model answers only while that computer is online."
                                 : "Botroom doesn’t know what this provider charges, so a bot uses it only when you pick it yourself.")])
      }
    }
    .formStyle(.grouped)
    .navigationTitle(ollama ? "Add Ollama" : "Add an OpenAI-compatible provider")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .modifier(SecretVisit(entry: entry))
  }

  private var ollamaGuide: some View {
    DisclosureGroup("How to set up Ollama", isExpanded: $guide) {
      ServiceSteps(steps: [
        "Install Ollama on the computer that will run the models, then pull one: ollama pull qwen3:8b.",
        "To reach it from another machine, make it listen on the network. macOS: launchctl setenv OLLAMA_HOST \"0.0.0.0:11434\", then restart Ollama. Linux: systemctl edit ollama.service, add Environment=\"OLLAMA_HOST=0.0.0.0:11434\", then reload and restart.",
        "Ollama’s default context window is 4096 tokens. To raise it, set OLLAMA_CONTEXT_LENGTH=8192 (or more) the same way.",
        "Enter the computer’s address above.",
      ], cost: "Free. You pay only for the computer’s electricity.")
      .textSelection(.enabled)
      ServiceLinkRow(label: "Download Ollama", url: URL(string: "https://ollama.com/download")!)
    }
  }

  private func test() {
    guard ready else { return }
    result = nil
    page.forget(CustomProvidersStore.Key.create)
    let secret = entry.peek("key")
    Task { result = await store.test(draft, key: secret) }
  }

  private func save() {
    guard ready, page.canChange else { return }
    result = nil
    let secret = entry.take("key")
    Task { if await store.create(draft, key: secret) { done() } }
  }
}
