import BotroomCore
import BotroomDesign
import SwiftUI

struct SchedulesSection: View {
  let name: String
  let store: BotWorkStore
  let address: BotroomAddress
  @Binding var sheet: WorkSheet?
  let openCard: (String) -> Void

  var body: some View {
    if let value = store.value {
      let schedules = value.schedules.filter { !$0.isWatch }
      Section("Schedules") {
        ForEach(value.proposals) { proposal in
          Button { openCard("schedule-\(proposal.id)") } label: { ProfileRow(label: proposal.prompt, help: proposal.line(workspaceZone: value.workspaceZone)) { ProfileChevron() } }
            .buttonStyle(.plain)
            .accessibilityIdentifier("schedule.proposal.\(proposal.id)")
        }
        ForEach(schedules) { schedule in
          ScheduleRow(name: name, schedule: schedule, store: store, zone: value.workspaceZone, address: address) { sheet = .schedule(schedule) }
        }
        Button { sheet = .newSchedule } label: {
          Label("Schedule a task…", systemImage: "plus").font(Typography.body).foregroundStyle(Palette.muted)
            .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("schedule.new")
      }
    } else if let problem = store.readError {
      Section("Schedules") { ProfileFailure(words: problem) { Task { await store.refresh() } } }
    }
  }
}

private struct ScheduleRow: View {
  let name: String
  let schedule: BotSchedule
  let store: BotWorkStore
  let zone: String?
  let address: BotroomAddress
  let edit: () -> Void
  @State private var wanted: Bool?
  @Environment(\.dynamicTypeSize) private var typeSize

  private var short: String { String(schedule.title.prefix(60)) }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
      layout {
        Button(action: edit) {
          VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
              Text(schedule.title).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(2)
              if schedule.callMe {
                Image(systemName: "phone.fill")
                  .font(.system(size: 11, weight: .semibold))
                  .foregroundStyle(Palette.muted)
                  .accessibilityLabel("Calls your iPhone")
              }
            }
            Text(schedule.line(workspaceZone: zone)).font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(3)
          }
          .multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(schedule.spec == nil)
        .accessibilityLabel("Edit “\(short)”")
        .accessibilityValue(schedule.line(workspaceZone: zone))
        .accessibilityIdentifier("schedule.edit.\(schedule.id)")
        Toggle("", isOn: Binding { wanted ?? schedule.enabled } set: { on in
          wanted = on
          Task {
            await store.setEnabled(schedule, on)
            wanted = nil
          }
        })
        .labelsHidden()
        .toggleStyle(BotroomSwitchToggleStyle())
        .disabled(store.pending != nil)
        .accessibilityLabel("\(wanted ?? schedule.enabled ? "Pause" : "Resume") “\(short)”")
        .accessibilityIdentifier("schedule.toggle.\(schedule.id)")
      }
      if schedule.canRunNow {
        let running = store.pending == BotWorkStore.Pending(id: schedule.id, action: .run)
        let snoozing = store.pending == BotWorkStore.Pending(id: schedule.id, action: .snooze)
        let skipping = store.pending == BotWorkStore.Pending(id: schedule.id, action: .skip)
        HStack(spacing: 14) {
          ProfileAction(running ? "Running…" : "Run now", identifier: "schedule.run.\(schedule.id)") { Task { await store.runNow(schedule) } }
            .accessibilityLabel("Run “\(short)” now")
            .disabled(store.pending != nil)
          if schedule.enabled {
            Menu {
              Button("15 minutes") { Task { await store.snooze(schedule, minutes: 15) } }
              Button("30 minutes") { Task { await store.snooze(schedule, minutes: 30) } }
              Button("1 hour") { Task { await store.snooze(schedule, minutes: 60) } }
            } label: {
              Text(snoozing ? "Snoozing…" : "Snooze")
                .font(Typography.meta.weight(.medium))
                .foregroundStyle(Palette.muted)
            }
            .disabled(store.pending != nil)
            .accessibilityLabel("Snooze “\(short)”")
            .accessibilityIdentifier("schedule.snooze.\(schedule.id)")

            ProfileAction(skipping ? "Skipping…" : "Skip next", color: Palette.muted, identifier: "schedule.skip.\(schedule.id)") {
              Task { await store.skipNext(schedule) }
            }
            .accessibilityLabel("Skip next run of “\(short)”")
            .disabled(store.pending != nil)
          }
        }
      }
      if let words = schedule.suppressedWords(botName: name) {
        Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      if let ending = schedule.ending { EndingNote(ending: ending, address: address) }
      if let problem = store.problems[schedule.id] { ProfileFailure(words: problem, identifier: "schedule.problem") }
    }
    .padding(.vertical, 2)
  }
}

struct WorkNoticeBar: View {
  let store: BotWorkStore

  var body: some View {
    if let notice = store.notice {
      NoticeBar(words: notice.words, canUndo: store.pending == nil, undo: notice.canUndo ? { Task { await store.undoLast() } } : nil) { store.dismissNotice() }
        .task(id: notice) { AccessibilityNotification.Announcement(notice.words).post() }
    }
  }
}
