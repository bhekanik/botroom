import BotroomCore
import BotroomDesign
import SwiftUI

struct HouseholdSharingView: View {
  let room: RoomStore

  private var services: RoomServices { room.services }
  private var store: HouseholdSharingStore { services.household }

  private var sources: [(value: Bool, error: String?)] {
    [(services.chatGPT.page.value != nil, services.chatGPT.page.pageError),
     (services.openRouter.page.value != nil, services.openRouter.page.pageError),
     (services.customProviders.page.value != nil, services.customProviders.page.pageError),
     (services.webSearch.page.value != nil, services.webSearch.page.pageError),
     (room.voicePreferences.value != nil, room.voicePreferences.page.pageError),
     (services.workspace != nil, services.tools.workspace.pageError)]
  }

  var body: some View {
    let rows = room.householdKeys
    let sources = sources
    Form {
      Section(HouseholdKey.title) {
        if !rows.isEmpty {
          ForEach(rows) { row($0) }
        } else if sources.allSatisfy({ $0.value || $0.error != nil }) {
          ServiceWords(title: HouseholdKey.emptyLabel, help: HouseholdKey.emptyHelp).accessibilityIdentifier("settings.household.empty")
        } else {
          ServiceWords(title: HouseholdKey.title, help: "Checking…")
        }
      }
      if sources.contains(where: { $0.error != nil }) {
        Section {
          ServiceProblem(message: "Couldn’t load every key you could share.")
          Button("Check again") { Task { await room.refreshHouseholdKeys() } }.accessibilityIdentifier("settings.household.retry")
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Household sharing")
    .task { await room.refreshHouseholdKeys() }
  }

  @ViewBuilder private func row(_ key: HouseholdKey) -> some View {
    let pending = store.pending.contains(key.id)
    Toggle(isOn: Binding(get: { key.shared }, set: { on in Task { await room.shareWithHousehold(key, enabled: on) } })) {
      ServiceWords(title: key.label, help: key.help)
    }
    .disabled(pending)
    .accessibilityIdentifier("settings.household.\(key.id)")
    if let problem = store.problems[key.id] {
      ServiceProblem(message: problem).accessibilityIdentifier("settings.household.problem")
    }
  }
}
