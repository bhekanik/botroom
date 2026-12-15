import BotroomCore
import BotroomDesign
import SwiftUI

struct QuietHoursSettingsView: View {
  let room: RoomStore
  @State private var adding = false

  private var store: QuietHoursStore { room.services.quietHours }
  private var page: ServicePage<WorkspaceQuietHours> { store.page }

  var body: some View {
    List {
      if let error = page.pageError {
        Section {
          Text(error).foregroundStyle(Palette.destructive).accessibilityIdentifier("quietHours.readProblem")
          Button("Check again") { Task { await page.refresh() } }
            .disabled(page.busy)
            .accessibilityIdentifier("quietHours.retry")
        }
      }
      Section {
        if let hours = page.value {
          if hours.windows.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
              Text("No quiet windows set").foregroundStyle(Palette.foreground)
              Text("Pick a preset or add your own.").font(Typography.meta).foregroundStyle(Palette.muted)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("quietHours.empty")
          }
          ForEach(Array(hours.windows.enumerated()), id: \.offset) { index, window in
            HStack(spacing: 8) {
              Text(window.words).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
              Spacer(minLength: 8)
              Button {
                Task { await store.remove(at: index) }
              } label: {
                Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.muted)
                  .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
              }
              .buttonStyle(.borderless)
              .disabled(!page.canChange)
              .accessibilityLabel("Remove \(window.words)")
              .accessibilityIdentifier("quietHours.remove.\(index)")
            }
          }
        } else if page.pageError == nil {
          ProgressView().accessibilityLabel("Loading quiet hours").accessibilityIdentifier("quietHours.loading")
        }
      } footer: {
        Text("Bot heartbeats automatically shift out of these windows with zero background spend and zero pings. You can also add windows for one bot in its Details.")
          .font(.footnote.weight(.regular)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      }
      if room.hasLoaded, room.timeZone == nil {
        Section {
          SettingsPageLink { TimezoneSettingsView(settings: room.timezonePreference) } label: {
            VStack(alignment: .leading, spacing: 2) {
              Text("These hours follow UTC").foregroundStyle(Palette.foreground)
              Text("Choose a timezone to use your local time.").font(Typography.meta).foregroundStyle(Palette.muted)
            }
          }
          .accessibilityIdentifier("quietHours.utc")
        }
      }
      if page.value != nil {
        Section("Add") {
          ForEach(QuietWindow.presets) { preset in
            Button { Task { await store.add(preset.window) } } label: {
              Label(preset.title, systemImage: "plus.circle").foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!page.canChange || page.value?.windows.contains(preset.window) == true)
            .accessibilityIdentifier("quietHours.preset.\(preset.window.label ?? preset.title)")
          }
          Button { adding = true } label: {
            Label("Custom window…", systemImage: "plus").foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .disabled(!page.canChange)
          .accessibilityIdentifier("quietHours.custom")
        }
      }
      if let problem = page.error(for: QuietHoursStore.Key.change), !adding {
        Section {
          Text(problem).foregroundStyle(Palette.destructive).accessibilityIdentifier("quietHours.problem")
            .task(id: problem) { AccessibilityNotification.Announcement(problem).post() }
        }
      }
    }
    .navigationTitle("Quiet hours")
    .task { await page.watch() }
    .sheet(isPresented: $adding) {
      QuietWindowSheet(title: "Add quiet window", description: "Every bot skips checks during this time.", problem: { page.error(for: QuietHoursStore.Key.change) }) { window in
        await store.add(window)
      }
    }
  }
}
