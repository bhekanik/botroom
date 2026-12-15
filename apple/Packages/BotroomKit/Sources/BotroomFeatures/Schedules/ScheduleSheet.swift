import BotroomCore
import BotroomDesign
import SwiftUI

struct ScheduleSheet: View {
  let name: String
  let store: BotWorkStore
  let schedule: BotSchedule?
  let zone: String?
  @State private var form: ScheduleForm
  @State private var prompt: String
  @State private var preview: Preview?
  @State private var requestId = UUID().uuidString.lowercased()
  @State private var sent: Draft?
  @State private var saving = false
  @State private var deleting = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  private struct Preview: Equatable { let spec: WireValue; let result: SchedulePreview }
  private struct Draft: Equatable { let prompt: String; let spec: WireValue }

  static let promptLimit = 16_000

  init(name: String, store: BotWorkStore, schedule: BotSchedule?, zone: String?) {
    self.name = name
    self.store = store
    self.schedule = schedule
    self.zone = zone
    let place = zone ?? TimeZone.current.identifier
    _form = State(initialValue: schedule?.spec.map { ScheduleForm($0, zone: place, callMe: schedule?.callMe == true) } ?? ScheduleForm(zone: place))
    _prompt = State(initialValue: schedule?.prompt ?? "")
  }

  private var removed: Bool { schedule.map { schedule in store.fresh && store.value.map { now in !now.schedules.contains { $0.id == schedule.id } } == true } ?? false }
  private var editing: BotSchedule? { removed ? nil : schedule }
  private var mayEdit: Bool { editing?.runsAsYou ?? true }
  private var mayDelete: Bool { editing?.canDelete(mine: store.value?.mine == true) ?? false }
  private var watch: Bool { editing?.isWatch ?? false }
  private var task: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var spec: WireValue? { try? form.body() }
  private var formProblem: String? {
    do { _ = try form.body(); return nil } catch { return error.words }
  }
  private var shown: SchedulePreview? { preview.flatMap { $0.spec == spec ? $0.result : nil } }
  private var ready: Bool {
    guard case .runs(let runs)? = shown else { return false }
    return !runs.isEmpty && !task.isEmpty
  }
  private var unchanged: Bool {
    guard let editing, let before = editing.spec else { return false }
    return prompt == editing.prompt && ScheduleForm(before, zone: zone ?? TimeZone.current.identifier, callMe: editing.callMe) == form
  }

  private var title: String { editing == nil ? "Schedule a task" : "Edit schedule" }
  private var description: String {
    guard let editing else { return "Runs even when this app is closed, with the permissions the bot already has. It grants nothing new." }
    if !mayEdit { return BotScheduleWords.notYours }
    return "Runs with the permissions \(name) already has.\(editing.enabled ? "" : " It stays paused until you turn it on.")"
  }
  private var confirm: String { editing != nil ? "Save" : removed ? "Create as new schedule" : "Create schedule" }
  private var reason: String? {
    if saving || deleting || !mayEdit { return nil }
    if task.isEmpty { return "Add a task to save." }
    if unchanged { return "No changes yet." }
    if ready { return nil }
    return shown == nil && formProblem == nil ? "Wait for the next runs to show." : "Fix the schedule above to save."
  }

  var body: some View {
    ProfileFormSheet(title: title, description: description, confirm: confirm, busy: saving || deleting ? "Saving…" : nil, ready: ready && mayEdit && !unchanged && !watch,
               problem: problem, cancel: removed ? "Close" : Copy.cancel, identifier: "schedule.save", height: 620, run: save) {
      VStack(alignment: .leading, spacing: 16) {
        if removed { ProfileProblemText("This schedule was removed. Your fields are still here: create it as a new schedule, or close.") }
        fields.disabled(!mayEdit)
        if let reason { Text(reason).font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("schedule.reason") }
        if mayDelete {
          Button(role: .destructive, action: remove) {
            Text(deleting ? "Deleting…" : "Delete").font(Typography.body).foregroundStyle(Palette.destructive)
              .frame(maxWidth: .infinity, minHeight: 44)
              .background(Palette.card, in: RoundedRectangle(cornerRadius: 14))
              .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border))
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("schedule.delete")
        }
      }
    }
    .task { if store.value == nil || !store.fresh { await store.refresh() } }
    .task(id: spec) { await work() }
    .onChange(of: prompt) { _, now in if now.utf16.count > Self.promptLimit { prompt = ReplyText.prefix(now, Self.promptLimit) } }
  }

  @ViewBuilder private var fields: some View {
    ProfileField(label: "Task") {
      TextField("Task", text: $prompt, prompt: Text("What should \(name) do?").foregroundStyle(Palette.muted), axis: .vertical)
        .lineLimit(3...8).panelInput().accessibilityIdentifier("schedule.prompt")
    }
    if watch {
      if let editing { Text(editing.line(workspaceZone: zone)).font(Typography.meta).foregroundStyle(Palette.muted) }
    } else {
      ProfileField(label: "Repeat") {
        ProfilePicker(label: "Repeat", options: ScheduleForm.Repeat.allCases.map { ($0, $0.label) }, selection: $form.kind, identifier: "schedule.repeat")
      }
      switch form.kind {
      case .daily: time
      case .weekly: days; time
      case .monthly:
        ProfileField(label: "Day of the month", hint: "In a shorter month, a day it doesn’t have runs on its last day.") {
          ProfilePicker(label: "Day of the month", options: ScheduleForm.monthDays.map { ($0, $0 == "last" ? "Last day" : $0) }, selection: $form.day, identifier: "schedule.day")
        }
        time
      case .interval: interval
      case .once:
        ProfileField(label: "When", hint: "In this device’s time.") {
          DatePicker("When", selection: $form.at).labelsHidden().accessibilityIdentifier("schedule.at")
        }
      }
      if form.usesZone {
        let deviceZone = TimeZone.current.identifier
        let deviceCity = deviceZone.split(separator: "/").last.map { $0.replacingOccurrences(of: "_", with: " ") } ?? deviceZone
        if deviceZone != form.zone {
          HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
              Text("This device is in \(deviceCity) time")
                .font(Typography.meta.weight(.medium))
                .foregroundStyle(Palette.foreground)
              Text("Schedule is currently set to \(form.zone).")
                .font(Typography.caption)
                .foregroundStyle(Palette.muted)
            }
            Spacer(minLength: 4)
            Button("Use \(deviceCity) time") {
              Haptics.play(.selection)
              form.zone = deviceZone
            }
            .font(Typography.caption.weight(.semibold))
            .foregroundStyle(Palette.primary)
            .buttonStyle(.plain)
            .accessibilityIdentifier("schedule.zone.useDevice")
          }
          .padding(10)
          .background(Palette.accent.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
        }
        ProfileField(label: "Timezone") {
          TextField("Timezone", text: $form.zone, prompt: Text("")).panelInput().autocorrectionDisabled().accessibilityIdentifier("schedule.zone")
        }
      }
      ProfileField(
        label: "Delivery",
        hint: form.callMe
          ? "Runs just before the time and rings your iPhone like a phone call once \(name)’s reply is ready."
          : "Posts \(name)’s reply in Botroom without ringing your iPhone."
      ) {
        Picker("Delivery", selection: $form.callMe) {
          Text("In Botroom").tag(false)
          Text("Call my iPhone").tag(true)
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("schedule.callMe")
      }
      nextRuns
    }
  }

  private var time: some View {
    ProfileField(label: "Time") { ClockPicker(label: "Time", time: $form.time).accessibilityIdentifier("schedule.time") }
  }

  private var days: some View {
    ProfileField(label: "On") { DayPicker(form: $form) }
  }

  @ViewBuilder private var interval: some View {
    ProfileField(label: "Every (minutes)", hint: "At least 5. 120 is every two hours.") {
      TextField("Every (minutes)", text: $form.minutes, prompt: Text("")).panelInput().frame(maxWidth: 140)
        #if os(iOS)
        .keyboardType(.numberPad)
        #endif
        .accessibilityIdentifier("schedule.minutes")
    }
    Toggle(isOn: $form.windowed) {
      VStack(alignment: .leading, spacing: 2) {
        Text("Only at certain times").font(Typography.meta.weight(.medium))
        Text("Chosen days, between two times").font(Typography.caption).foregroundStyle(Palette.muted)
      }
    }
    .accessibilityIdentifier("schedule.windowed")
    if form.windowed {
      days
      HStack(alignment: .top, spacing: 12) {
        ProfileField(label: "From") { ClockPicker(label: "From", time: $form.start) }
        ProfileField(label: "Until") { ClockPicker(label: "Until", time: $form.end) }
      }
      if form.crossesMidnight { Text("Runs past midnight into the next morning.").font(Typography.caption).foregroundStyle(Palette.muted) }
    }
  }

  private var nextRuns: some View {
    VStack(alignment: .leading, spacing: 4) {
      if let formProblem {
        Text(formProblem).foregroundStyle(Palette.muted)
      } else if let shown {
        switch shown {
        case .runs(let runs) where runs.isEmpty: Text("That schedule never runs. Change it.")
        case .runs(let runs):
          Text("\(form.spec()?.words(workspaceZone: zone) ?? "") · next runs").foregroundStyle(Palette.muted)
          ForEach(runs.prefix(3), id: \.self) { Text(BotSchedule.moment($0, zone: form.usesZone ? form.zone : nil)).monospacedDigit() }
        case .failed(let message): Text(message).foregroundStyle(Palette.destructive)
        case .dropped: EmptyView()
        }
      } else {
        Text("Working out the next runs…").foregroundStyle(Palette.muted)
      }
    }
    .font(Typography.meta)
    .fixedSize(horizontal: false, vertical: true)
    .padding(12)
    .frame(maxWidth: .infinity, minHeight: 64, alignment: .topLeading)
    .background(Palette.accent.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("schedule.preview")
  }

  private func work() async {
    guard let spec, !watch else { return }
    try? await Task.sleep(for: .milliseconds(250))
    guard !Task.isCancelled else { return }
    let result = await store.preview(spec)
    if !Task.isCancelled, result != .dropped { preview = Preview(spec: spec, result: result) }
  }

  private func save() {
    guard let spec, ready else { return }
    let draft = Draft(prompt: prompt, spec: spec)
    if let sent, sent != draft { requestId = UUID().uuidString.lowercased() }
    sent = draft
    saving = true
    problem = nil
    Task {
      let outcome = if let editing { await store.edit(editing, prompt, spec) } else { await store.create(prompt, spec, requestId: requestId) }
      saving = false
      finish(outcome)
    }
  }

  private func remove() {
    guard let editing else { return }
    deleting = true
    problem = nil
    Task {
      let outcome = await store.delete(editing)
      deleting = false
      finish(outcome)
    }
  }

  private func finish(_ outcome: ChangeOutcome) {
    let key = schedule?.id ?? BotWorkStore.newKey
    switch outcome {
    case .done: store.clearProblem(key); dismiss()
    case .refused(let message): problem = message; store.clearProblem(key)
    case .dropped: break
    }
  }
}

enum BotScheduleWords { static let notYours = "Set up by someone else. It runs as them, so only they can change it." }

private struct DayPicker: View {
  @Binding var form: ScheduleForm

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 6) {
        ForEach(ScheduleForm.week, id: \.day) { day in
          let on = form.days.contains(day.day)
          Button { form.toggle(day.day) } label: {
            Text(day.short.prefix(1)).font(Typography.meta.weight(.medium)).foregroundStyle(on ? Palette.primaryForeground : Palette.muted)
              .frame(width: 38, height: 38).background(on ? Palette.primary : Palette.accent, in: Circle())
              .frame(minHeight: 44).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel(day.short)
          .accessibilityAddTraits(on ? .isSelected : [])
          .accessibilityIdentifier("schedule.day.\(day.short)")
        }
      }
      HStack(spacing: 16) {
        ProfileAction("Weekdays", color: Palette.muted) { form.days = ScheduleForm.weekdays }
        ProfileAction("Every day", color: Palette.muted) { form.days = ScheduleForm.everyDay }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Days")
  }
}

struct ClockPicker: View {
  let label: String
  @Binding var time: String

  var body: some View {
    DatePicker(label, selection: Binding { Self.date(time) } set: { time = Self.words($0) }, displayedComponents: .hourAndMinute)
      .labelsHidden()
  }

  private static var calendar: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    return calendar
  }

  static func date(_ time: String) -> Date {
    let parts = time.split(separator: ":").compactMap { Int($0) }
    let day = calendar.startOfDay(for: .now)
    guard parts.count == 2 else { return day }
    return calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: day) ?? day
  }

  static func words(_ date: Date) -> String {
    let parts = calendar.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
  }
}

extension View {
  func panelInput(_ font: Font = Typography.body) -> some View {
    textFieldStyle(.plain).font(font).foregroundStyle(Palette.foreground)
      .padding(12)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 1))
  }
}
