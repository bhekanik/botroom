import BotroomCore
import BotroomDesign
import SwiftUI

struct ModelRankingView: View {
  let services: RoomServices
  @State private var entry = SecretEntry()
  @State private var editing = false

  private var store: OpenRouterStore { services.openRouter }
  private var page: ServicePage<OpenRouterSettings> { store.page }
  private var owner: Bool { services.workspace?.owner ?? false }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value, let rankings = value.rankings {
        let measured = page.pending == OpenRouterStore.Key.ranking ? !rankings.measured : rankings.measured
        Section {
          Toggle(isOn: Binding(get: { measured }, set: { on in Task { await store.rank(measured: on) } })) {
            ServiceWords(title: "Rank by measured data", help: rankings.measured
              ? "Intelligence Index from Artificial Analysis, speed measured by OpenRouter, refreshed daily." : "Off: the newest model of each curated family.")
          }
          .disabled(!owner || !idle)
          .accessibilityIdentifier("settings.ranking.measured")
          if let undo = store.undo {
            HStack {
              Text(undo.words).foregroundStyle(Palette.muted)
              Spacer()
              Button("Undo") { Task { await store.undoRanking() } }.foregroundStyle(Palette.primary).disabled(!idle)
                .accessibilityIdentifier("settings.ranking.undo")
            }
          }
          ServiceOutcome(page: page, keys: [OpenRouterStore.Key.ranking])
        } footer: {
          VStack(alignment: .leading, spacing: 4) {
            if services.workspace?.owner == false { ModelsFootnote(lines: [.init(text: "Only the workspace owner can change this.")]) }
            if rankings.measured, owner, rankings.key?.connected == false {
              ModelsFootnote(lines: [.init(text: "Add a free Artificial Analysis key to rank by measured data. Until then the curated families are used.")])
            }
            if owner, let error = rankings.error { ModelsFootnote(lines: [.init(text: "\(error) Botroom keeps using the last good data.", problem: true)]) }
            if value.usesMeasuredData {
              Text("Intelligence: [Artificial Analysis](https://artificialanalysis.ai/) · Speed: OpenRouter").font(.footnote.weight(.regular)).foregroundStyle(Palette.muted)
            }
          }
        }
        if owner, let key = rankings.key { keySection(value, key) }
      } else {
        Section { ServiceLoad(page: page, title: "OpenRouter", failed: "Couldn’t load your OpenRouter settings") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("How Fast and Strongest are chosen")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .modifier(SecretVisit(entry: entry))
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .onChange(of: page.landedLate) { _, key in
      if key == OpenRouterStore.Key.rankingKey { editing = false; page.forget(OpenRouterStore.Key.rankingKey) }
    }
  }

  private func keySection(_ value: OpenRouterSettings, _ key: OpenRouterSettings.RankingKey) -> some View {
    Section {
      ServiceRow(title: "Artificial Analysis", tone: value.rankingKeyTone, status: value.rankingKeyStatus)
      if !editing {
        ServiceActions {
          if key.connected {
            Button("Replace") { editing = true }.disabled(!idle)
            Button("Remove", role: .destructive) { Task { await store.removeRankingKey() } }.disabled(!idle).accessibilityIdentifier("settings.ranking.remove")
          } else {
            Button("Add key") { editing = true }.disabled(!idle || !key.storage).accessibilityIdentifier("settings.ranking.add")
          }
        }
      }
      ServiceOutcome(page: page, keys: [OpenRouterStore.Key.removeRankingKey])
      if editing {
        ServiceKeyForm(label: key.connected ? "New Artificial Analysis API key" : "Artificial Analysis API key", entry: entry,
                       saving: page.pending == OpenRouterStore.Key.rankingKey, canSave: idle, problem: page.error(for: OpenRouterStore.Key.rankingKey),
                       detail: "Botroom checks it with Artificial Analysis, then stores it encrypted for the whole workspace.",
                       guide: .init(steps: ["Sign in to Artificial Analysis (a free account works).", "Open API key management and create a key.", "Copy the key and paste it here."],
                                    cost: "Free. The free tier allows 100 requests a day; Botroom uses about one.",
                                    link: URL(string: "https://artificialanalysis.ai/api-key-management-redirect"))) { secret in
          Task { if await store.saveRankingKey(secret) { editing = false } }
        } cancel: {
          page.forget(OpenRouterStore.Key.rankingKey)
          editing = false
        }
      }
    } footer: {
      ServiceStorageNotice(workspace: services.workspace, available: key.storage)
    }
  }
}
