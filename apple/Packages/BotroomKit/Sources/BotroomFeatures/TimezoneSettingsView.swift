import BotroomCore
import BotroomDesign
import SwiftUI

struct TimezoneSettingsView: View {
  let settings: TimezoneStore
  @State private var search = ""
  @State private var options: [TimezoneOption] = []
  private let device = TimeZone.current.identifier

  var body: some View {
    List {
      if let error = settings.error {
        Section {
          Text(error).foregroundStyle(Palette.destructive)
          Button("Check again") { Task { await settings.refresh() } }
            .disabled(settings.busy)
            .accessibilityIdentifier("settings.timezone.retry")
        }
      }
      if search.isEmpty {
        Section {
          LabeledContent("Current", value: settings.selected.map { TimezoneOption(id: $0).place } ?? "Not set")
            .accessibilityIdentifier("settings.timezone.current")
          if settings.selected != device {
            Button("Use this device’s timezone (\(TimezoneOption(id: device).place))") { choose(device) }
              .disabled(!settings.canChange)
              .accessibilityIdentifier("settings.timezone.device")
          }
        } footer: {
          VStack(alignment: .leading, spacing: 4) {
            Text("Follows your phone or computer when its timezone changes. Existing schedules keep theirs.")
            if let row = settings.lastChange { lastChange(row) }
            if let problem = settings.undoProblem {
              Text(problem).foregroundStyle(Palette.destructive).accessibilityIdentifier("settings.timezone.undoProblem")
            }
          }
          .font(.footnote.weight(.regular)).foregroundStyle(.secondary)
        }
      }
      Section {
        ForEach(options.filter { $0.matches(search) }) { row($0) }
      }
    }
    .searchable(text: $search, prompt: "Find a city or region")
    .navigationTitle("Timezone")
    .overlay {
      if !search.isEmpty, !options.contains(where: { $0.matches(search) }) { ContentUnavailableView.search(text: search) }
    }
    .onChange(of: settings.value, initial: true) { options = TimezoneOption.all(including: settings.value) }
    .task { await settings.refresh() }
  }

  private func lastChange(_ row: PreferenceAuditRow) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      Text(settings.lastChangeWords(row)).monospacedDigit().fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("settings.timezone.lastChange")
      if settings.offersUndo {
        Button { Task { await settings.undo() } } label: {
          Text("Undo").underline().foregroundStyle(Palette.foreground).frame(minWidth: 44, minHeight: CardLayout.isPhone ? 44 : 20, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!settings.canUndo || settings.undoing)
        .accessibilityIdentifier("settings.timezone.undo")
      }
    }
  }

  private func choose(_ timezone: String) { Task { await settings.set(timezone) } }

  private func row(_ option: TimezoneOption) -> some View {
    Button { choose(option.id) } label: {
      TimezoneOptionLabel(option: option, chosen: settings.selected == option.id)
    }
    .buttonStyle(.plain)
    .disabled(!settings.canChange)
    .accessibilityAddTraits(settings.selected == option.id ? [.isSelected] : [])
    .accessibilityIdentifier("settings.timezone.\(option.id)")
  }
}

struct TimezoneOptionLabel: View {
  let option: TimezoneOption
  let chosen: Bool

  var body: some View {
    HStack {
      VStack(alignment: .leading) {
        Text(option.place).foregroundStyle(.primary)
        Text(option.id.replacingOccurrences(of: "_", with: " ")).font(.footnote).foregroundStyle(.secondary)
      }
      Spacer()
      if chosen { Image(systemName: "checkmark").accessibilityHidden(true) }
    }
    .frame(minHeight: 44)
    .contentShape(Rectangle())
  }
}
