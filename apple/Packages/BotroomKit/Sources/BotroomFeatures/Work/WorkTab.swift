import BotroomCore
import BotroomDesign
import SwiftUI

enum WorkSheet: Identifiable {
  case newSchedule
  case schedule(BotSchedule)
  case standing(BotSchedule)

  var id: String {
    switch self {
    case .newSchedule: "new"
    case .schedule(let schedule): "schedule-\(schedule.id)"
    case .standing(let schedule): "standing-\(schedule.id)"
    }
  }
}

struct WorkSheetView: View {
  let sheet: WorkSheet
  let name: String
  let store: BotWorkStore
  let zone: String?

  var body: some View {
    switch sheet {
    case .newSchedule: ScheduleSheet(name: name, store: store, schedule: nil, zone: zone)
    case .schedule(let schedule): ScheduleSheet(name: name, store: store, schedule: schedule, zone: zone)
    case .standing(let schedule): StandingSheet(store: store, schedule: schedule)
    }
  }
}

struct WorkTab: View {
  let bot: RosterBot
  let name: String
  let room: RoomStore
  let store: BotWorkStore
  let webhooks: BotWebhooksStore
  let requests: BotRequestsStore
  let address: BotroomAddress
  @Binding var sheet: WorkSheet?
  @Binding var webhookSheet: WebhookModal?
  let openCard: (String) -> Void
  let openGroup: (_ id: String, _ card: String) -> Void

  var body: some View {
    WaitingSectionsView(bot: bot, name: name, room: room, store: requests, open: openCard, openGroup: openGroup)
    if let value = store.value {
      if value.chatId == nil {
        Section { ProfileEmpty(words: "Talk to \(name) first to see its open work.", identifier: "work.empty") }
      } else {
        if let problem = store.readError, !store.fresh { Section { ProfileFailure(words: problem) { Task { await store.refresh() } } } }
        Section(value.items.isEmpty ? "Open work" : "Open work (\(value.items.count))") {
          if value.items.isEmpty {
            ProfileEmpty(words: "No open work. \(name) adds an item here when it owns a multi-step task.", identifier: "work.none")
          }
          ForEach(value.items) { WorkRow(item: $0, zone: value.zone, address: address, goalCard: value.goalCards[$0.id], openCard: openCard) }
        }
        if !value.watches.isEmpty {
          Section("Watches (\(value.watches.count))") {
            ForEach(value.watches) { schedule in WatchRow(schedule: schedule, store: store) { sheet = .standing(schedule) } }
          }
        }
        SchedulesSection(name: name, store: store, address: address, sheet: $sheet, openCard: openCard)
        EventTriggersSection(name: name, store: webhooks, sheet: $webhookSheet)
        Section {} footer: {
          Text("This is the bot’s own ledger, not a permission. Your decision rights and approvals still apply.")
            .font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
    } else if let problem = store.readError {
      Section { ProfileFailure(words: problem) { Task { await store.refresh() } } }
    } else {
      Section { Text("Reading \(name)’s work…").font(Typography.meta).foregroundStyle(Palette.muted) }
    }
  }
}

private struct WorkRow: View {
  let item: WorkItem
  let zone: TimeZone
  let address: BotroomAddress
  let goalCard: String?
  let openCard: (String) -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
      layout {
        Text(item.title).font(Typography.body).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
        if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
        Text(item.state).font(Typography.caption).foregroundStyle(Palette.muted)
          .padding(.horizontal, 8).padding(.vertical, 2).background(Palette.accent, in: Capsule())
      }
      if !item.doneWhen.isEmpty { line(item.doneWhen) }
      if let ending = item.ending { EndingNote(ending: ending, address: address) }
      ForEach(item.lines(zone: zone), id: \.self) { line($0) }
      if let goal = item.goal, goal.state != "ended", let card = goalCard {
        ProfileAction(goal.state == "limit" ? "Open in chat to allow more or stop" : "Open goal in chat", identifier: "work.goal.\(item.id)") { openCard(card) }
      }
    }
    .padding(.vertical, 2)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("work.item.\(item.id)")
  }

  private func line(_ words: String) -> some View {
    Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
  }
}

private struct WatchRow: View {
  let schedule: BotSchedule
  let store: BotWorkStore
  let change: () -> Void

  private var busy: Bool { store.pending != nil }
  private var toggling: Bool { store.pending == BotWorkStore.Pending(id: schedule.id, action: .toggle) }
  private var removing: Bool { store.pending == BotWorkStore.Pending(id: schedule.id, action: .remove) }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(schedule.watch?.title ?? "Mail watch").font(Typography.body).foregroundStyle(Palette.foreground)
      if let watch = schedule.watch { line("\(watch.arrival) · \(schedule.enabled ? watch.rhythm : "Paused")") }
      if schedule.enabled {
        let age = LibraryFile.age(schedule.watchLastArrival)
        line(age.isEmpty ? "Nothing has arrived yet" : "Last arrival \(age)")
        if schedule.watchProblem { line("Could not check this source. The watch will try again without skipping anything.") }
      }
      if let watch = schedule.watch, !watch.choices.isEmpty { line(watch.standingLine) }
      if schedule.runsAsYou {
        WrappedRow(spacing: 18) {
          ProfileAction(toggling ? (schedule.enabled ? "Pausing…" : "Resuming…") : (schedule.enabled ? "Pause" : "Resume"), identifier: "watch.toggle.\(schedule.id)") {
            Task { await store.setEnabled(schedule, !schedule.enabled) }
          }
          if schedule.watch?.choices.isEmpty == false { ProfileAction("Change", identifier: "watch.change.\(schedule.id)", run: change) }
          ProfileAction(removing ? "Removing…" : "Remove", color: Palette.destructive, identifier: "watch.remove.\(schedule.id)") { Task { await store.removeWatch(schedule) } }
        }
        .disabled(busy)
      }
      if let problem = store.problems[schedule.id] { ProfileFailure(words: problem) }
    }
    .padding(.vertical, 2)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("work.watch.\(schedule.id)")
  }

  private func line(_ words: String) -> some View {
    Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
  }
}

struct StandingSheet: View {
  let store: BotWorkStore
  let schedule: BotSchedule
  @State private var selected: Set<String>
  @State private var saving = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  init(store: BotWorkStore, schedule: BotSchedule) {
    self.store = store
    self.schedule = schedule
    _selected = State(initialValue: Set(schedule.watch?.granted ?? []))
  }

  var body: some View {
    ProfileFormSheet(title: schedule.watch?.title ?? "Watch", description: "It does these on its own. Each is recorded and you can undo it for 30 days.", confirm: "Save",
               busy: saving ? "Saving…" : nil, problem: problem, identifier: "standing.save", height: 380, run: save) {
      VStack(alignment: .leading, spacing: 4) {
        ForEach(schedule.watch?.choices ?? [], id: \.tool) { choice in
          Toggle(choice.words, isOn: Binding { selected.contains(choice.tool) } set: { on in
            if on { selected.insert(choice.tool) } else { selected.remove(choice.tool) }
          })
          .font(Typography.body)
          .padding(.vertical, 6)
          .accessibilityIdentifier("standing.\(choice.tool)")
        }
      }
    }
  }

  private func save() {
    saving = true
    problem = nil
    Task {
      let outcome = await store.setStanding(schedule, selected)
      saving = false
      switch outcome {
      case .done: store.clearProblem(schedule.id); dismiss()
      case .refused(let message): problem = message; store.clearProblem(schedule.id)
      case .dropped: break
      }
    }
  }
}
