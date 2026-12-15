import BotroomCore
import BotroomDesign
import SwiftUI

struct CustomProviderView: View {
  let services: RoomServices
  let id: String
  @State private var removing = false
  @State private var advanced = false
  @State private var editingFilter = false
  @State private var filter = ""
  @State private var model = ""
  @Environment(\.dismiss) private var dismiss

  private var store: CustomProvidersStore { services.customProviders }
  private var page: ServicePage<CustomProviders> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let provider = store.value?.provider(id) {
        Section {
          ServiceRow(title: provider.name, tone: .online, status: provider.status).accessibilityIdentifier("settings.custom.status")
          if provider.mine {
            ServiceActions {
              Button(page.pending == CustomProvidersStore.Key.test(id) ? "Testing…" : "Test connection") { Task { await store.testConnection(id) } }
                .disabled(!idle).accessibilityIdentifier("settings.custom.test")
              Button("Remove", role: .destructive) { removing = true }.disabled(!idle).accessibilityIdentifier("settings.custom.remove")
            }
            ServiceOutcome(page: page, keys: [CustomProvidersStore.Key.test(id), CustomProvidersStore.Key.remove(id)])
          }
        }
        if provider.mine {
          if !provider.isKeyless { Section { ServiceWords(title: "API key", help: provider.keyStatus) } }
          Section {
            DisclosureGroup(isExpanded: $advanced) {
              filterRows(provider)
              addRows
            } label: {
              Text("Advanced").accessibilityIdentifier("settings.custom.advanced")
            }
          }
        } else {
          Section { ServiceHouseholdRow(workspace: services.workspace, what: provider.name) }
        }
      } else if store.value == nil {
        Section { ServiceLoad(page: page, title: "Providers", failed: "Couldn’t load your other providers") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle(store.value?.provider(id)?.name ?? "Provider")
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .onChange(of: store.value.map { $0.provider(id) == nil } ?? false) { _, gone in if gone { dismiss() } }
    .alert("Remove \(store.value?.provider(id)?.name ?? "")?", isPresented: $removing) {
      Button("Keep it", role: .cancel) {}
      Button("Remove provider", role: .destructive) { Task { await store.remove(id) } }
    } message: {
      Text(store.value?.provider(id)?.removeMessage ?? "")
    }
  }

  @ViewBuilder private func filterRows(_ provider: CustomProvider) -> some View {
    ServiceWords(title: "Model filter", help: provider.filterSentence)
    if editingFilter {
      ServiceTextField(label: "Model filter", text: $filter, hint: CustomProvidersStore.filterHelp, limit: 2000, mono: true, id: "filter")
      ServiceActions {
        Button("Save filter") { Task { if await store.setFilter(id, filter) { editingFilter = false } } }.disabled(!idle)
          .accessibilityIdentifier("settings.custom.saveFilter")
        Button(Copy.cancel) { editingFilter = false }
      }
    } else {
      ServiceActions {
        Button("Change") { filter = provider.filterText; editingFilter = true }.disabled(!idle).accessibilityLabel("Change the model filter")
          .accessibilityIdentifier("settings.custom.changeFilter")
      }
    }
    ServiceOutcome(page: page, keys: [CustomProvidersStore.Key.filter(id)])
  }

  @ViewBuilder private var addRows: some View {
    ServiceTextField(label: "Add a model by hand", text: $model, limit: 200, mono: true, id: "model")
    ServiceActions {
      Button("Add") { Task { if await store.addModel(id, model) { model = "" } } }
        .disabled(!idle || model.trimmingCharacters(in: .whitespaces).isEmpty).accessibilityLabel("Add the model")
        .accessibilityIdentifier("settings.custom.addModel")
    }
    ServiceOutcome(page: page, keys: [CustomProvidersStore.Key.add(id)])
  }
}
