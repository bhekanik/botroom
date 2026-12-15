import BotroomCore
import BotroomDesign
import SwiftUI

struct OpenRouterSettingsView: View {
  let room: RoomStore
  @State private var entry = SecretEntry()
  @State private var editing = false
  @State private var removing = false

  private var services: RoomServices { room.services }
  private var store: OpenRouterStore { services.openRouter }
  private var page: ServicePage<OpenRouterSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value {
        Section {
          ServiceRow(title: "OpenRouter", tone: value.tone, status: value.status).accessibilityIdentifier("settings.openrouter.status")
          if !editing { actions(value) }
          ServiceOutcome(page: page, keys: [OpenRouterStore.Key.remove, OpenRouterStore.Key.refresh])
        } footer: {
          ServiceStorageNotice(workspace: services.workspace, available: value.storage)
        }
        if value.usingHouseholdKey, !value.connected, !editing {
          Section { ServiceHouseholdRow(workspace: services.workspace, what: "OpenRouter key", canAdd: idle && value.storage) { editing = true } }
        }
        if editing { form(value) }
        if value.connected {
          Section {
            SettingsPageLink { UsageSettingsView(room: room) } label: {
              ServiceWords(title: "Spend and monthly limit", help: "Set or change the limit where all spending is managed.")
            }
            .accessibilityIdentifier("settings.openrouter.usage")
          }
        }
      } else {
        Section { ServiceLoad(page: page, title: "OpenRouter", failed: "Couldn’t load your OpenRouter settings") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("OpenRouter")
    .modifier(SecretVisit(entry: entry))
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .onChange(of: page.landedLate) { _, key in
      if key == OpenRouterStore.Key.save { editing = false; page.forget(OpenRouterStore.Key.save) }
    }
    .alert("Remove your OpenRouter key?", isPresented: $removing) {
      Button("Keep it", role: .cancel) {}
      Button("Remove key", role: .destructive) { Task { await store.remove() } }
    } message: {
      Text("Bots and chats set to an OpenRouter model stop working for your requests until you add a key again. Nothing switches to your subscription. Your spend history stays.")
    }
  }

  @ViewBuilder private func actions(_ value: OpenRouterSettings) -> some View {
    if value.connected {
      ServiceActions {
        if value.canRefresh {
          Button(page.pending == OpenRouterStore.Key.refresh ? "Refreshing…" : "Refresh list") { Task { await store.refreshList() } }
            .disabled(!idle).accessibilityIdentifier("settings.openrouter.refresh")
        }
        Button("Replace") { editing = true }.disabled(!idle).accessibilityIdentifier("settings.openrouter.replace")
        Button("Remove", role: .destructive) { removing = true }.disabled(!idle).accessibilityIdentifier("settings.openrouter.remove")
      }
    } else if !value.usingHouseholdKey {
      ServiceActions {
        Button("Add your key") { editing = true }.disabled(!idle || !value.storage).accessibilityIdentifier("settings.openrouter.add")
      }
    }
  }

  private func form(_ value: OpenRouterSettings) -> some View {
    Section {
      ServiceKeyForm(label: value.connected ? "New OpenRouter API key" : "OpenRouter API key", placeholder: "sk-or-…", entry: entry,
                     saving: page.pending == OpenRouterStore.Key.save, canSave: idle, problem: page.error(for: OpenRouterStore.Key.save),
                     detail: "Botroom checks it with OpenRouter, then stores it encrypted. You’ll only see its last four characters.",
                     guide: .init(steps: ["Sign in to OpenRouter and open Keys.",
                                          "Choose Create Key and name it Botroom. Set a credit limit there if you want a ceiling.",
                                          "Add credits under Credits first; usage is prepaid. Copy the key. It starts sk-or-."],
                                  cost: "You pay each model’s price per token from your credits.", link: URL(string: "https://openrouter.ai/keys"))) { key in
        Task { if await store.save(key) { editing = false } }
      } cancel: {
        page.forget(OpenRouterStore.Key.save)
        editing = false
      }
    }
  }
}
