import BotroomCore
import BotroomDesign
import SwiftUI

struct SearchSetupCardRow: View {
  let mark: SearchSetupMark
  let room: RoomStore
  @State private var entry = SecretEntry()
  @State private var adding = false
  @AppStorage private var hidden: Bool
  @Environment(\.openURL) private var openURL

  init(mark: SearchSetupMark, room: RoomStore) {
    self.mark = mark
    self.room = room
    _hidden = AppStorage(wrappedValue: false, "search.setup.hidden.\(mark.id)")
  }

  private var store: WebSearchStore { room.services.webSearch }
  private var page: ServicePage<WebSearchSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Group {
      switch SearchSetupCard.state(store.value, failed: page.pageError != nil, resumable: mark.resumable) {
      case .loading:
        EmptyView()
      case .failed where hidden, .needed where hidden:
        EmptyView()
      case .failed:
        box(label: "Web search setup") {
          Text("Couldn’t load web search setup.").font(Typography.meta).foregroundStyle(Palette.destructive)
          ServiceActions {
            Button(Copy.tryAgain) { Task { await page.refresh() } }.disabled(page.busy)
            settings
            notNow
          }
        }
        .accessibilityIdentifier("conversation.searchSetup.failed")
      case .ready(let words):
        Label { Text(words) } icon: { Image(systemName: "checkmark") }
          .font(Typography.meta).foregroundStyle(Palette.muted)
          .padding(.leading, 24).padding(.vertical, 4)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityIdentifier("conversation.searchSetup.ready")
      case .needed(let intro, let resumes):
        box(label: "Web search needs a provider") {
          Label { Text("Web search needs a provider").font(Typography.body.weight(.medium)) } icon: { Image(systemName: "globe") }
          Text(intro).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          if let value = store.value {
            ServiceSteps(steps: value.setup.steps, cost: value.setup.cost)
            if let link = value.setup.link { ServiceLinkRow(label: value.setup.linkLabel, url: link) }
          }
          if let resumes { Text(resumes).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
          if adding, let value = store.value {
            ServiceKeyForm(label: "\(value.label) API key", placeholder: "tvly-…", entry: entry, saving: page.pending == WebSearchStore.Key.save,
                           canSave: idle, problem: page.error(for: WebSearchStore.Key.save)) { key in
              Task { if await store.save(key) { adding = false } }
            } cancel: {
              page.forget(WebSearchStore.Key.save)
              adding = false
            }
          } else {
            ServiceActions {
              Button("Add key") { adding = true }
                .buttonStyle(.borderedProminent).tint(Palette.primary)
                .disabled(!idle || store.value?.storage != true)
                .accessibilityIdentifier("conversation.searchSetup.add")
              settings
              notNow
            }
          }
          ServiceStorageNotice(workspace: room.services.workspace, available: store.value?.storage ?? false)
        }
        .accessibilityIdentifier("conversation.searchSetup.needed")
      }
    }
    .modifier(SecretVisit(entry: entry))
    .task { await page.watch() }
    .onChange(of: page.landedLate) { _, key in if key == WebSearchStore.Key.save { adding = false; page.forget(WebSearchStore.Key.save) } }
  }

  private var settings: some View {
    Button("Web search settings") { openURL(SettingsPlace.webSearch.url(room.profile.address)) }
      .accessibilityIdentifier("conversation.searchSetup.settings")
  }

  private var notNow: some View {
    Button("Not now") { hidden = true }
      .accessibilityIdentifier("conversation.searchSetup.notNow")
  }

  private func box(label: String, @ViewBuilder _ content: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 12) { content() }
      .padding(16)
      .frame(maxWidth: 560, alignment: .leading)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.border, lineWidth: 1) }
      .padding(.leading, 24).padding(.vertical, 4)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .contain)
      .accessibilityLabel(label)
  }
}
