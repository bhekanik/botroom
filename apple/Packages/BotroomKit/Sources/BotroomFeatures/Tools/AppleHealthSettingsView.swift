import BotroomCore
import BotroomDesign
import SwiftUI

struct AppleHealthSettingsView: View {
  let room: RoomStore
  @State private var disconnecting = false

  private var store: AppleHealthStore { room.services.appleHealth }
  private var page: ServicePage<AppleHealthSettings> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil && !store.syncing }

  var body: some View {
    Form {
      if let value = store.value {
        Section {
          ServiceRow(title: "Apple Health", tone: value.tone, status: value.status)
            .accessibilityIdentifier("settings.appleHealth.status")
          ServiceActions {
            if store.supportsDeviceHealthKit {
              Button(store.syncing ? "Syncing…" : "Sync from Apple Health") {
                Task { await store.authorizeAndSync(days: 14) }
              }
              .disabled(!idle)
              .accessibilityIdentifier("settings.appleHealth.sync")
            }
            if value.connected {
              Button("Disconnect", role: .destructive) { disconnecting = true }
                .disabled(!idle)
                .accessibilityIdentifier("settings.appleHealth.disconnect")
            }
          }
          if let summary = store.lastLocalSyncSummary {
            Text(summary).font(.footnote).foregroundStyle(Palette.muted)
          }
          ServiceProblem(message: store.syncError)
          ServiceOutcome(page: page, keys: [AppleHealthStore.Key.config, AppleHealthStore.Key.disconnect])
        } header: {
          Text("Sync status")
        } footer: {
          ModelsFootnote(lines: [.init(text: "Your health data stays private to your own bots and 1:1 chats. Overlapping Fitbit Air and Apple Watch samples deduplicate automatically.")])
        }

        Section("Latest synced data") {
          LabeledContent("Samples", value: "\(value.sync.totalSamples)")
          LabeledContent("Latest sleep", value: value.sync.latestSleepAt ?? "None yet")
          LabeledContent("Latest HRV", value: value.sync.latestHrvAt ?? "None yet")
          LabeledContent("Latest workout", value: value.sync.latestWorkoutAt ?? "None yet")
          LabeledContent(
            "Detected devices",
            value: value.sync.detectedSources.isEmpty ? "None yet" : value.sync.detectedSources.joined(separator: ", ")
          )
        }

        Section("Coaching preferences") {
          Picker(
            "Fitness focus",
            selection: Binding(
              get: { value.fitnessFocus },
              set: { focus in Task { await store.updateFocus(focus) } }
            )
          ) {
            Text("Balanced fitness").tag("general")
            Text("Endurance").tag("endurance")
            Text("Strength").tag("strength")
            Text("Longevity and balance").tag("longevity")
          }
          .disabled(!idle)
          .accessibilityIdentifier("settings.appleHealth.focus")
        }
      } else {
        Section("Apple Health") {
          ServiceLoad(page: page, title: "Apple Health", failed: "Couldn’t load your Apple Health settings")
        }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("Apple Health")
    .task { await page.watch() }
    .alert("Disconnect Apple Health?", isPresented: $disconnecting) {
      Button("Keep it", role: .cancel) {}
      Button("Disconnect only", role: .destructive) {
        Task { await store.disconnect(deleteData: false) }
      }
      Button("Disconnect and delete data", role: .destructive) {
        Task { await store.disconnect(deleteData: true) }
      }
    } message: {
      Text("Disconnecting stops syncing and revokes any push webhook URL.")
    }
  }
}
