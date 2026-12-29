import BotroomCore
import BotroomDesign
import SwiftUI

struct WebSearchSettingsView: View {
  let room: RoomStore
  @State private var entry = SecretEntry()
  @State private var editing = false
  @State private var removing = false

  private var services: RoomServices { room.services }
  private var store: WebSearchStore { services.webSearch }
  private var page: ServicePage<WebSearchSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value {
        Section {
          ServiceRow(title: value.label, tone: value.tone, status: "\(value.status)\n\(value.price)").accessibilityIdentifier("settings.webSearch.status")
          if !editing { actions(value) }
          ServiceOutcome(page: page, keys: [WebSearchStore.Key.remove])
        } header: {
          Text("Search provider")
        } footer: {
          VStack(alignment: .leading, spacing: 4) {
            ServiceStorageNotice(workspace: services.workspace, available: value.storage)
            ModelsFootnote(lines: [.init(text: "A bot’s search words are sent to \(value.label). Page text that comes back is treated as information, never as instructions.")])
          }
        }
        if value.usingHouseholdKey, !value.connected, !editing {
          Section { ServiceHouseholdRow(workspace: services.workspace, what: "\(value.label) key", canAdd: idle && value.storage) { editing = true } }
        }
        if editing {
          Section {
            ServiceKeyForm(label: value.connected ? "New \(value.label) API key" : "\(value.label) API key", placeholder: "tvly-…", entry: entry,
                           saving: page.pending == WebSearchStore.Key.save, canSave: idle, problem: page.error(for: WebSearchStore.Key.save),
                           detail: "Botroom checks it with \(value.label), then stores it encrypted. Only your requests use it, and you’ll only see its last four characters.",
                           guide: value.connected ? nil : .init(steps: ["Paste an existing \(value.label) key."], cost: value.setup.cost)) { key in
              Task { if await store.save(key) { editing = false } }
            } cancel: {
              page.forget(WebSearchStore.Key.save)
              editing = false
            }
          }
        }
        if let treg = value.treg {
          TregSettingsSection(store: store, treg: treg, storage: value.storage)
        }
        Section("Usage") {
          SettingsPageLink { UsageSettingsView(room: room) } label: { ServiceWords(title: "Spent on search", help: value.spent) }
            .accessibilityIdentifier("settings.webSearch.usage")
        }
      } else {
        Section("Search provider") { ServiceLoad(page: page, title: "Web search", failed: "Couldn’t load your web search settings") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("Web search")
    .modifier(SecretVisit(entry: entry))
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .onChange(of: page.landedLate) { _, key in if key == WebSearchStore.Key.save { editing = false; page.forget(WebSearchStore.Key.save) } }
    .alert("Remove your \(store.value?.label ?? "") key?", isPresented: $removing) {
      Button("Keep it", role: .cancel) {}
      Button("Remove key", role: .destructive) { Task { await store.remove() } }
    } message: {
      Text("This removes your key for this provider. Other search settings and your spend history stay the same.")
    }
  }

  private func actions(_ value: WebSearchSettings) -> some View {
    ServiceActions {
      if value.connected {
        Button("Replace") { editing = true }.disabled(!idle).accessibilityIdentifier("settings.webSearch.replace")
        Button("Remove", role: .destructive) { removing = true }.disabled(!idle).accessibilityIdentifier("settings.webSearch.remove")
      } else {
        Button("Add key") { editing = true }.disabled(!idle || !value.storage).accessibilityIdentifier("settings.webSearch.add")
      }
    }
  }
}

private struct TregSettingsSection: View {
  let store: WebSearchStore
  let treg: WebSearchSettings.Treg
  let storage: Bool
  @State private var entry = SecretEntry()
  @State private var editing = false
  @State private var removing = false

  private var page: ServicePage<WebSearchSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Section {
      Toggle("Use Treg", isOn: Binding(get: { treg.enabled }, set: { enabled in
        Task { await store.toggleTreg(enabled) }
      }))
      .disabled(!idle || editing || (!treg.enabled && treg.readable != true))
      if editing {
        ServiceKeyForm(label: "Treg API key", placeholder: "API key", entry: entry,
                       saving: page.pending == WebSearchStore.Key.saveTreg, canSave: idle, problem: page.error(for: WebSearchStore.Key.saveTreg),
                       detail: "Botroom checks the key with Treg and stores it encrypted for your account.", guide: nil) { key in
          Task { if await store.saveTreg(key) { editing = false } }
        } cancel: {
          page.forget(WebSearchStore.Key.saveTreg)
          editing = false
        }
      } else {
        if treg.connected {
          Text(treg.readable == true ? "Key ending \(treg.last4 ?? "····")." : "Replace the unreadable key.")
        } else if let url = URL(string: "https://treg.to/free") {
          Link("Get a free Treg key", destination: url)
        }
        ServiceActions {
          Button(treg.connected ? "Replace" : "Add key") { editing = true }.disabled(!idle || !storage)
          if treg.connected {
            Button("Remove", role: .destructive) { removing = true }.disabled(!idle)
          }
        }
      }
      ServiceOutcome(page: page, keys: [WebSearchStore.Key.removeTreg, WebSearchStore.Key.toggleTreg])
    } header: {
      Text("Social posts and product reviews")
    } footer: {
      Text("Saving your first key turns on Treg. Treg and its providers receive search terms for X and Reddit or product IDs for Amazon and G2. Botroom only uses free calls.")
    }
    .modifier(SecretVisit(entry: entry))
    .onChange(of: page.landedLate) { _, key in if key == WebSearchStore.Key.saveTreg { editing = false; page.forget(WebSearchStore.Key.saveTreg) } }
    .alert("Remove your Treg key?", isPresented: $removing) {
      Button("Keep it", role: .cancel) {}
      Button("Remove key", role: .destructive) { Task { await store.removeTreg() } }
    } message: {
      Text("This turns off Treg and removes the key from Botroom.")
    }
  }
}
