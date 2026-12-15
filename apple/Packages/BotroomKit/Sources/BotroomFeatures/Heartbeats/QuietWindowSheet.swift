import BotroomCore
import BotroomDesign
import SwiftUI

struct QuietWindowSheet: View {
  let title: String
  let description: String
  let problem: () -> String?
  let add: (QuietWindow) async -> Bool
  @State private var weekly = false
  @State private var label = ""
  @State private var startDay = 5
  @State private var endDay = 6
  @State private var start = 22 * 60 + 30
  @State private var end = 7 * 60
  @State private var adding = false
  @Environment(\.dismiss) private var dismiss

  private var window: QuietWindow {
    weekly
      ? .weekly(startDay: startDay, start: QuietWindow.clock(minutes: start), endDay: endDay, end: QuietWindow.clock(minutes: end), label: label)
      : .daily(start: QuietWindow.clock(minutes: start), end: QuietWindow.clock(minutes: end), label: label)
  }

  private var ready: Bool { start != end || (weekly && startDay != endDay) }

  var body: some View {
    ProfileFormSheet(title: title, description: description, confirm: "Add", busy: adding ? "Adding…" : nil, ready: ready, problem: problem(), height: 560, run: save) {
      VStack(alignment: .leading, spacing: 16) {
        ProfileField(label: "Type") {
          Picker("Type", selection: $weekly) {
            Text("Daily").tag(false)
            Text("Weekly").tag(true)
          }
          .pickerStyle(.segmented).labelsHidden()
          .accessibilityLabel("Type")
          .accessibilityIdentifier("quietWindow.kind")
        }
        ProfileField(label: "Label (optional)") {
          TextField("For example, Sleep", text: $label)
            .font(Typography.body)
            .textFieldStyle(.roundedBorder)
            .accessibilityLabel("Label")
            .accessibilityIdentifier("quietWindow.label")
        }
        if weekly { day("From day", $startDay, id: "quietWindow.startDay") }
        time("Start", $start, id: "quietWindow.start")
        if weekly { day("To day", $endDay, id: "quietWindow.endDay") }
        time("End", $end, id: "quietWindow.end")
        if !ready {
          Text("Start and end can’t be the same time.").font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
    }
  }

  private func day(_ label: String, _ selection: Binding<Int>, id: String) -> some View {
    ProfileField(label: label) {
      ProfilePicker(label: label, options: QuietWindow.days.enumerated().map { ($0.offset, $0.element) }, selection: selection, identifier: id)
    }
  }

  private func time(_ label: String, _ minutes: Binding<Int>, id: String) -> some View {
    ProfileField(label: label) {
      DatePicker(label, selection: Binding(get: { Self.date(minutes.wrappedValue) }, set: { minutes.wrappedValue = Self.minutes($0) }), displayedComponents: .hourAndMinute)
        .labelsHidden()
        .environment(\.calendar, Self.clock)
        .environment(\.timeZone, Self.clock.timeZone)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
  }

  private func save() {
    guard !adding, ready else { return }
    adding = true
    Task {
      let done = await add(window)
      adding = false
      if done { dismiss() }
    }
  }

  private static let clock: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    return calendar
  }()

  private static func date(_ minutes: Int) -> Date {
    clock.date(from: DateComponents(year: 2001, month: 1, day: 1, hour: minutes / 60, minute: minutes % 60)) ?? .distantPast
  }

  private static func minutes(_ date: Date) -> Int {
    let parts = clock.dateComponents([.hour, .minute], from: date)
    return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
  }
}
