import BotroomCore
import BotroomDesign
import SwiftUI

struct HomeAssistantSettingsView: View {
  let room: RoomStore
  @State private var entry = SecretEntry()
  @State private var address = ""
  @State private var editing = false
  @State private var removing = false

  private var services: RoomServices { room.services }
  private var store: HomeAssistantStore { services.homeAssistant }
  private var page: ServicePage<HomeAssistantSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value {
        Section {
          ServiceRow(title: value.host ?? "Home Assistant", tone: value.tone, status: value.status).accessibilityIdentifier("settings.homeAssistant.status")
          if !editing { actions(value) }
          ServiceOutcome(page: page, keys: [HomeAssistantStore.Key.remove])
        } header: {
          Text("Your Home Assistant")
        } footer: {
          VStack(alignment: .leading, spacing: 4) {
            ServiceStorageNotice(workspace: services.workspace, available: value.storage, what: "the token")
            ModelsFootnote(lines: [.init(text: "Changing a device asks you first. You can allow that one change, or grant one kind of device, such as lights, for 30 or 90 days. Locks, alarms, garage doors and scripts ask every time.")])
          }
        }
        if editing { form(value) }
      } else {
        Section("Your Home Assistant") { ServiceLoad(page: page, title: "Home Assistant", failed: "Couldn’t load your Home Assistant settings") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("Home Assistant")
    .modifier(SecretVisit(entry: entry))
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .onChange(of: page.landedLate) { _, key in if key == HomeAssistantStore.Key.connect { editing = false; page.forget(HomeAssistantStore.Key.connect) } }
    .alert("Remove your Home Assistant?", isPresented: $removing) {
      Button("Keep it", role: .cancel) {}
      Button("Remove", role: .destructive) { Task { await store.remove() } }
    } message: {
      Text("Your bots stop seeing and controlling your devices until you add it again. You can also delete the token in Home Assistant.")
    }
  }

  private func actions(_ value: HomeAssistantSettings) -> some View {
    ServiceActions {
      if value.connected {
        Button("Replace") { edit(value) }.disabled(!idle).accessibilityIdentifier("settings.homeAssistant.replace")
        Button("Remove", role: .destructive) { removing = true }.disabled(!idle).accessibilityIdentifier("settings.homeAssistant.remove")
      } else {
        Button("Add") { edit(value) }.disabled(!idle || !value.storage).accessibilityIdentifier("settings.homeAssistant.add")
      }
    }
  }

  private func edit(_ value: HomeAssistantSettings) {
    address = value.url ?? ""
    editing = true
  }

  private func form(_ value: HomeAssistantSettings) -> some View {
    Section {
      ServiceSteps(steps: value.setup.steps)
      ServiceActions {
        if let link = HomeAssistantSettings.tokenPage(address) { ServiceLinkRow(label: "Open your token page", url: link) }
        if let link = value.setup.link { ServiceLinkRow(label: "Home Assistant’s guide", url: link) }
      }
      ServiceTextField(label: "Home Assistant address", text: $address, placeholder: "https://home.example.com", limit: 300, id: "address")
        .disabled(page.pending == HomeAssistantStore.Key.connect)
      ServiceKeyForm(label: value.connected ? "New long-lived access token" : "Long-lived access token", entry: entry,
                     saving: page.pending == HomeAssistantStore.Key.connect,
                     canSave: idle && !address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, problem: page.error(for: HomeAssistantStore.Key.connect),
                     detail: "Botroom checks them with your Home Assistant, then stores the token encrypted. Only your requests use it, no bot ever sees it, and you’ll only see its last four characters.") { token in
        Task { if await store.connect(address, token: token) { editing = false } }
      } cancel: {
        page.forget(HomeAssistantStore.Key.connect)
        editing = false
      }
    }
  }
}
