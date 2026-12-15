import BotroomCore
import BotroomDesign
import SwiftUI

struct PickerModelsView<Extra: View, Controls: View>: View {
  let title: String
  let shown: [PickerRow]
  var more: [PickerRow] = []
  var moreLabel = "Show more"
  var searchLabel: String?
  var empty = "Nothing is shown from here yet."
  let canChange: Bool
  let pending: String?
  let problem: String?
  let toggle: (PickerRow, Bool) -> Void
  @ViewBuilder var controls: () -> Controls
  @ViewBuilder var extra: () -> Extra
  @State private var open = false
  @State private var search = ""
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static var limit: Int { 80 }

  var body: some View {
    let found = PickerRow.found(more, search: search)
    Form {
      Section {
        if shown.isEmpty { Text(empty).foregroundStyle(Palette.muted) }
        ForEach(shown) { row in toggleRow(row) }
        if let problem { ServiceProblem(message: problem) }
      }
      extra()
      if !more.isEmpty {
        Section {
          Button { withAnimation(reduceMotion ? nil : .snappy) { open.toggle() } } label: {
            HStack {
              Text("\(moreLabel) (\(more.count))").foregroundStyle(Palette.foreground)
              Spacer()
              Image(systemName: "chevron.right").imageScale(.small).foregroundStyle(Palette.muted).rotationEffect(.degrees(open ? 90 : 0)).accessibilityHidden(true)
            }
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityValue(open ? "Expanded" : "Collapsed")
          .accessibilityIdentifier("settings.picker.more")
          if open {
            controls()
            if let searchLabel {
              ServiceTextField(label: searchLabel, text: $search, placeholder: "Search by name",
                               hint: search.allSatisfy(\.isWhitespace) ? "\(more.count) models" : "\(found.count) of \(more.count) models", limit: 100, id: "search")
            }
            if found.isEmpty { Text("No models match").foregroundStyle(Palette.muted) }
            ForEach(found.prefix(Self.limit)) { row in toggleRow(row) }
          }
        } footer: {
          if open, found.count > Self.limit { ModelsFootnote(lines: [.init(text: "Showing \(Self.limit) of \(found.count). Search to narrow the list.")]) }
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle(title)
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
  }

  private func toggleRow(_ row: PickerRow) -> some View {
    Toggle(isOn: Binding(get: { pending == row.id ? !row.on : row.on }, set: { toggle(row, $0) })) {
      ServiceWords(title: row.label, help: row.help)
    }
    .disabled(!canChange)
    .accessibilityLabel("Show \(row.label) in pickers")
    .accessibilityIdentifier("settings.picker.\(row.id)")
  }
}

struct SubscriptionPickerView: View {
  let models: ModelsStore

  var body: some View {
    let value = models.value
    PickerModelsView(title: "ChatGPT", shown: value?.pickerRows ?? [], more: value?.olderPickerRows ?? [], moreLabel: "Show older models",
                     canChange: value?.owner == true && value?.picker != nil && models.canChange, pending: pendingId, problem: nil) { row, on in
      guard let change = value?.showing(row.id, on) else { return }
      Task { await models.set(change) }
    } controls: {
      EmptyView()
    } extra: {
      Section {
        ModelsOutcome(target: .picker, settings: models)
        if models.errorTarget == nil, let error = models.error { ModelsProblem(message: error, settings: models) }
      } footer: {
        if value?.owner == false { ModelsFootnote(lines: [.init(text: "Only the workspace owner can change which ones show.")]) }
      }
    }
    .task { await models.watch() }
  }

  private var pendingId: String? {
    guard case .picker(let show, let hide) = models.pending, let picker = models.value?.picker else { return nil }
    return show.symmetricDifference(picker.show).union(hide.symmetricDifference(picker.hide)).first
  }
}

struct OpenRouterPickerView: View {
  let services: RoomServices
  @State private var includeHidden = false
  @State private var changed: String?

  private var store: OpenRouterStore { services.openRouter }

  var body: some View {
    let value = store.value
    PickerModelsView(title: "OpenRouter · Pay per use", shown: value?.shownRows ?? [], more: value?.moreRows(includeHidden: includeHidden) ?? [],
                     moreLabel: "Show all OpenRouter models", searchLabel: "Search OpenRouter models",
                     empty: value?.loadsModels == true ? value?.modelsError ?? "Loading your OpenRouter models…" : "No OpenRouter models are listed yet.",
                     canChange: store.page.canChange && store.page.pending == nil, pending: store.page.pending.map { String($0.dropFirst("model:".count)) },
                     problem: changed.flatMap { store.page.error(for: OpenRouterStore.Key.model($0)) }) { row, on in
      changed = row.id
      Task { await store.show(row.id, on) }
    } controls: {
      Toggle("Previews and dated versions", isOn: $includeHidden)
    } extra: {
      Section {
        SettingsPageLink("How Fast and Strongest are chosen") { ModelRankingView(services: services) }
          .accessibilityIdentifier("settings.picker.ranking")
      } footer: {
        if let value, !value.loadsModels {
          ModelsFootnote(lines: [value.modelsError.map { .init(text: $0, problem: true) }, .init(text: "Prices are per million tokens (input · output). \(value.rankingHelp)")].compactMap { $0 })
        }
      }
      ServicePageProblem(page: store.page)
    }
    .task { await store.page.watch() }
  }
}

struct CustomPickerView: View {
  let services: RoomServices
  let id: String
  @State private var changed: String?

  private var store: CustomProvidersStore { services.customProviders }

  var body: some View {
    let provider = store.value?.provider(id)
    let rows = provider?.rows ?? []
    PickerModelsView(title: provider?.name ?? "Provider", shown: rows.filter(\.on), more: rows.filter { !$0.on }, moreLabel: "Show the other models",
                     searchLabel: "Search \(provider?.name ?? "") models",
                     empty: "No models switched on. Test the connection, or add one by hand under Advanced.",
                     canChange: store.page.canChange && store.page.pending == nil,
                     pending: store.page.pending.flatMap { $0.hasPrefix("model:\(id):") ? String($0.dropFirst("model:\(id):".count)) : nil },
                     problem: changed.flatMap { store.page.error(for: CustomProvidersStore.Key.model(id, $0)) }) { row, on in
      changed = row.id
      Task { await store.show(id, row.id, on) }
    } controls: {
      EmptyView()
    } extra: {
      ServicePageProblem(page: store.page)
    }
    .task { await store.page.watch() }
  }
}
