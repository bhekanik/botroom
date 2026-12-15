import BotroomCore
import BotroomDesign
import SwiftUI

struct JobSearchSettingsView: View {
  let room: RoomStore
  @State private var entry = SecretEntry()
  @State private var editing = false
  @State private var removing = false

  private var services: RoomServices { room.services }
  private var store: JobSearchStore { services.jobSearch }
  private var page: ServicePage<JobSearchKey> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }
  private var household: Bool { services.workspace?.jobSearchUsesHouseholdKey ?? false }

  var body: some View {
    Form {
      if let value = store.value {
        Section {
          ServiceRow(title: "Firecrawl", tone: value.tone(household: household), status: value.status(household: household)).accessibilityIdentifier("settings.jobSearch.status")
          if !editing { actions(value) }
          ServiceOutcome(page: page, keys: [JobSearchStore.Key.remove])
        } header: {
          Text("Firecrawl key")
        } footer: {
          VStack(alignment: .leading, spacing: 4) {
            ServiceStorageNotice(workspace: services.workspace, available: value.available)
            ModelsFootnote(lines: [.init(text: JobSearchStore.help)])
          }
        }
        if household, !value.saved, !editing {
          Section { ServiceHouseholdRow(workspace: services.workspace, what: "Firecrawl key", canAdd: idle && value.available) { editing = true } }
        }
        if editing {
          Section {
            ServiceKeyForm(label: value.saved ? "New Firecrawl API key" : "Firecrawl API key", placeholder: "fc-…", entry: entry,
                           saving: page.pending == JobSearchStore.Key.save, save: "Save", saveBusy: "Saving…", canSave: idle,
                           problem: page.error(for: JobSearchStore.Key.save),
                           guide: .init(steps: ["Open firecrawl.dev and sign in, or create an account.",
                                                "Use a team with Alexandria access. The keyless free tier does not include it.",
                                                "Copy an API key. It starts with fc-."], link: JobSearchStore.keysURL)) { key in
              Task { if await store.save(key) { editing = false } }
            } cancel: {
              page.forget(JobSearchStore.Key.save)
              editing = false
            }
          }
        }
      } else {
        Section("Firecrawl key") { ServiceLoad(page: page, title: "Firecrawl key", failed: "Couldn’t load your key") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("Job search")
    .modifier(SecretVisit(entry: entry))
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .onChange(of: page.landedLate) { _, key in if key == JobSearchStore.Key.save { editing = false; page.forget(JobSearchStore.Key.save) } }
    .alert("Remove your Firecrawl key?", isPresented: $removing) {
      Button("Keep it", role: .cancel) {}
      Button("Remove key", role: .destructive) { Task { await store.remove() } }
    } message: {
      Text("Job search stops working for you until you add a key again.")
    }
  }

  private func actions(_ value: JobSearchKey) -> some View {
    ServiceActions {
      if value.saved {
        Button("Replace") { editing = true }.disabled(!idle).accessibilityIdentifier("settings.jobSearch.replace")
        Button("Remove", role: .destructive) { removing = true }.disabled(!idle).accessibilityIdentifier("settings.jobSearch.remove")
      } else {
        Button("Add key") { editing = true }.disabled(!idle || !value.available).accessibilityIdentifier("settings.jobSearch.add")
      }
    }
  }
}
