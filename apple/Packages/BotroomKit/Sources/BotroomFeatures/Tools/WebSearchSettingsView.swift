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
                           guide: value.connected ? nil : .init(steps: value.setup.steps, cost: value.setup.cost, link: value.setup.link, linkLabel: value.setup.linkLabel)) { key in
              Task { if await store.save(key) { editing = false } }
            } cancel: {
              page.forget(WebSearchStore.Key.save)
              editing = false
            }
          }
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
      Text("Your bots stop searching the web for your requests until you add a key again. Your spend history stays.")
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
