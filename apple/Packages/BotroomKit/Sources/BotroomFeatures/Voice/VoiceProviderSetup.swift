import BotroomCore
import BotroomDesign
import SwiftUI

struct VoiceProviderSetup: View {
  let room: RoomStore
  let value: VoicePreferences
  let provider: VoiceProvider
  let entry: SecretEntry
  @Binding var removing: Bool
  @State private var editing = false

  private var store: VoicePreferencesStore { room.voicePreferences }
  private var page: ServicePage<VoicePreferences> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }
  private var key: VoicePreferences.Key { value.key(provider.credential) }
  private var owner: String { room.services.workspace?.ownerName ?? "the owner" }

  var body: some View {
    Section("Set up") {
      if key.usingHouseholdKey, !key.connected {
        Text("Using \(owner)’s \(provider.credentialLabel?.lowercased() ?? "key") until you add your own. \(owner) sees how many calls and what they cost, never what you said.")
          .fixedSize(horizontal: false, vertical: true)
      }
      if provider.selfHosted {
        ServiceSteps(steps: provider.setup.steps, cost: provider.setup.cost)
      } else {
        ServiceSteps(steps: ["Use a key from your existing account."], cost: provider.setup.cost)
      }
      if let caveat = provider.caveat { Text(caveat).font(.footnote).fixedSize(horizontal: false, vertical: true) }
      if provider.selfHosted, let link = provider.setup.link { ServiceLinkRow(label: provider.setup.linkLabel, url: link) }
      if let credential = provider.credential, !provider.selfHosted { credentialRows(credential) }
    }
    if !provider.fields.isEmpty {
      Section {
        VoiceFieldsForm(store: store, provider: provider, entry: entry, tokenSaved: key.connected).id(fieldsId)
      } header: {
        Text("Settings")
      } footer: {
        if provider.selfHosted { ModelsFootnote(lines: [.init(text: "Botroom checks the server answers, then saves the address. Nothing is saved if it can’t connect.")]) }
      }
    }
    if provider.hasServer {
      Section {
        ServiceActions {
          Button("Forget this server", role: .destructive) { removing = true }.disabled(!idle).accessibilityIdentifier("settings.voice.forget")
        }
        ServiceOutcome(page: page, keys: [VoicePreferencesStore.Key.remove])
      }
    }
    if !value.storage {
      Section {} footer: { ServiceStorageNotice(workspace: room.services.workspace, available: false) }
    }
  }

  private var fieldsId: String { provider.fields.map { "\($0.id)=\($0.initial)" }.joined(separator: "&") }

  @ViewBuilder private func credentialRows(_ credential: String) -> some View {
    if key.connected, !editing {
      Text(key.line(provider.keyLabel)).accessibilityIdentifier("settings.voice.key")
      ServiceActions {
        Button("Replace") { editing = true }.disabled(!idle).accessibilityIdentifier("settings.voice.replace")
        Button("Remove", role: .destructive) { removing = true }.disabled(!idle).accessibilityIdentifier("settings.voice.remove")
      }
      ServiceOutcome(page: page, keys: [VoicePreferencesStore.Key.remove])
      if !key.readable { ServiceProblem(message: "Your saved key can’t be read. Remove it and add it again.") }
    } else {
      ServiceKeyForm(label: key.connected ? "New \(provider.keyLabel.lowercased())" : provider.keyLabel,
                     placeholder: provider.takesFile ? "{ \"type\": \"service_account\", … }" : "", entry: entry,
                     saving: page.pending == VoicePreferencesStore.Key.key, canSave: idle, problem: page.error(for: VoicePreferencesStore.Key.key),
                     detail: "Botroom checks it with the provider, then stores it encrypted. You’ll only see its last four characters.",
                     multiline: provider.takesFile, submit: { secret in Task { if await store.saveKey(credential, secret) { editing = false } } },
                     cancel: key.connected ? { page.forget(VoicePreferencesStore.Key.key); editing = false } : nil)
        .onChange(of: page.landedLate) { _, landed in if landed == VoicePreferencesStore.Key.key { editing = false } }
    }
  }
}

private struct VoiceFieldsForm: View {
  let store: VoicePreferencesStore
  let provider: VoiceProvider
  let entry: SecretEntry
  let tokenSaved: Bool
  @State private var values: [String: String]

  init(store: VoicePreferencesStore, provider: VoiceProvider, entry: SecretEntry, tokenSaved: Bool) {
    self.store = store
    self.provider = provider
    self.entry = entry
    self.tokenSaved = tokenSaved
    _values = State(initialValue: Dictionary(uniqueKeysWithValues: provider.fields.map { ($0.id, $0.initial) }))
  }

  private var page: ServicePage<VoicePreferences> { store.page }
  private var saving: Bool { page.pending == VoicePreferencesStore.Key.provider }
  private var changed: [String: String] {
    Dictionary(uniqueKeysWithValues: provider.fields.filter { values[$0.id] != $0.initial }.map { ($0.id, values[$0.id] ?? "") })
  }
  private var address: String { (values["baseUrl"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
  private var needsAddress: Bool { provider.selfHosted && address.isEmpty }
  private var dirty: Bool { !changed.isEmpty || !entry.isBlank("token") }
  private var why: String? { saving ? nil : needsAddress ? "Enter the server’s address first." : dirty ? nil : "No changes yet." }

  var body: some View {
    ForEach(provider.fields) { field in
      if field.type == "select" {
        Picker(field.label, selection: binding(field)) {
          if !field.options.contains(where: { $0.id == values[field.id] }) { Text(values[field.id] ?? "").tag(values[field.id] ?? "") }
          ForEach(field.options) { Text($0.label).tag($0.id) }
        }
        .pickerStyle(.menu)
        .disabled(saving)
        .accessibilityIdentifier("settings.voice.field.\(field.id)")
        if let help = field.help { Text(help).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
      } else {
        ServiceTextField(label: field.label, text: binding(field), placeholder: field.placeholder, hint: field.help, mono: field.isAddress, id: field.id).disabled(saving)
      }
    }
    if let help = provider.tokenHelp {
      ServiceKeyField(label: help, entry: entry, field: "token", hint: tokenSaved ? "A token is saved. Type a new one to replace it." : nil).disabled(saving)
    }
    ServiceActions {
      Button(saving ? (provider.selfHosted ? "Testing…" : "Saving…") : provider.selfHosted ? "Test and save" : "Save settings", action: save)
        .disabled(saving || !page.canChange || page.pending != nil || !dirty || needsAddress)
        .accessibilityIdentifier("settings.voice.saveFields")
      if let why { Text(why).font(.footnote).foregroundStyle(Palette.muted) }
    }
    ServiceOutcome(page: page, keys: [VoicePreferencesStore.Key.provider])
  }

  private func binding(_ field: VoiceProvider.Field) -> Binding<String> {
    Binding(get: { values[field.id] ?? "" }, set: { values[field.id] = $0 })
  }

  private func save() {
    guard page.canChange, page.pending == nil, dirty, !needsAddress else { return }
    var config = changed
    if provider.selfHosted { config["baseUrl"] = address }
    let token = entry.isBlank("token") ? nil : entry.take("token")
    Task { await store.saveProvider(provider, config: config, token: token) }
  }
}
