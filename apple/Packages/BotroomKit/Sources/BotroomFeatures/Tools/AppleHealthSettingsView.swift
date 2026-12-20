import BotroomCore
import BotroomDesign
import SwiftUI

extension View {
  func healthSharingAlert(isPresented: Binding<Bool>, allow: @escaping () -> Void) -> some View {
    alert("Share Apple Health data with your server?", isPresented: isPresented) {
      Button("Allow sync", action: allow)
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("Botroom sends the last 14 days of the health and fitness data you select, then syncs updates in the background. Your server stores it and may share it with its AI providers for fitness summaries and exercise plans. You can stop sync and delete samples in Settings → Tools → Apple Health.")
    }
  }
}

struct AppleHealthSettingsView: View {
  let room: RoomStore
  @State private var disconnecting = false
  @State private var confirmingSync = false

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
                confirmingSync = true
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
          ModelsFootnote(lines: [.init(text: "Your server stores the samples you share. Your bots can use them for fitness summaries in private chats. For medical advice, speak to a healthcare professional.")])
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
    .healthSharingAlert(isPresented: $confirmingSync) {
      Task { await store.authorizeAndSync(days: 14) }
    }
    .alert("Disconnect Apple Health?", isPresented: $disconnecting) {
      Button("Keep it", role: .cancel) {}
      Button("Disconnect only", role: .destructive) {
        Task { await store.disconnect(deleteData: false) }
      }
      Button("Disconnect and delete data", role: .destructive) {
        Task { await store.disconnect(deleteData: true) }
      }
    } message: {
      Text("This stops syncing and revokes the upload link. Deleting data removes your server’s samples. It keeps your Apple Health records and past conversations.")
    }
  }
}
