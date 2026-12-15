import BotroomCore
import BotroomDesign
import SwiftUI

struct HeartbeatSection: View {
  let store: BotHeartbeatStore
  let name: String
  @State private var adding = false
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    Section("Daily plan & wakes") {
      if let snapshot = store.value {
        if let problem = store.readError, !store.fresh {
          ProfileFailure(words: problem, identifier: "heartbeat.readProblem") { Task { await store.refresh() } }
        }
        rows(snapshot)
        if let problem = store.problem {
          ProfileFailure(words: problem, identifier: "heartbeat.problem")
            .task(id: problem) { AccessibilityNotification.Announcement(problem).post() }
        }
      } else if let problem = store.readError {
        ProfileFailure(words: problem, identifier: "heartbeat.readProblem") { Task { await store.refresh() } }
      } else {
        ProfileSkeleton()
      }
    }
  }

  @ViewBuilder private func rows(_ snapshot: HeartbeatSnapshot) -> some View {
    let heartbeat = snapshot.heartbeat
    ProfileRow(label: heartbeat.stateLabel, help: heartbeat.rhythm)
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("heartbeat.state")
    actions(heartbeat)
    if let next = heartbeat.nextBeatAt {
      ProfileRow(label: "Next daily plan") {
        Text(BotHeartbeat.when(next, zone: snapshot.zone)).font(Typography.meta).foregroundStyle(Palette.muted).multilineTextAlignment(.trailing)
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("heartbeat.next")
    }
    ForEach(snapshot.upcomingWakes) { wake in
      ProfileRow(label: wake.title, help: "Self-scheduled wake · \(BotHeartbeat.when(wake.nextActionAt, zone: snapshot.zone))") {
        Image(systemName: "clock").font(.system(size: 12)).foregroundStyle(Palette.muted).accessibilityHidden(true)
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("heartbeat.wake.\(wake.id)")
    }
    ForEach(snapshot.activeWatches) { watch in
      ProfileRow(label: watch.label, help: watch.helpText) {
        Image(systemName: "eye").font(.system(size: 12)).foregroundStyle(Palette.muted).accessibilityHidden(true)
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("heartbeat.watch.\(watch.id)")
    }
    ProfileRow(label: "Last plan", help: heartbeat.lastBeatAt == nil ? "No daily plans yet" : heartbeat.lastOutcomeWords.map { $0.prefix(1).uppercased() + $0.dropFirst() }) {
      if let last = heartbeat.lastBeatAt {
        Text(Self.ago(last)).font(Typography.meta).foregroundStyle(Palette.muted)
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("heartbeat.last")
    if let summary = heartbeat.lastSummary, !summary.isEmpty {
      VStack(alignment: .leading, spacing: 3) {
        Text("Last result").font(Typography.body).foregroundStyle(Palette.foreground)
        Text(summary).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("heartbeat.summary")
    }
    if let change = snapshot.rhythmChange { undo(change, zone: snapshot.zone) }
    if let agenda = heartbeat.agenda, !agenda.isEmpty {
      DisclosureGroup("Standing focus") {
        Text(agenda).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
          .accessibilityIdentifier("heartbeat.agenda")
      }
      .font(Typography.body)
      .accessibilityIdentifier("heartbeat.agendaToggle")
    }
    quiet(heartbeat)
  }

  private func actions(_ heartbeat: BotHeartbeat) -> some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    return layout {
      let paused = heartbeat.isPaused
      button(paused ? "Resume" : "Pause", symbol: paused ? "play.fill" : "pause.fill", working: store.pending == .pause, busyTitle: nil, id: "heartbeat.pause",
             label: paused ? "Resume \(name)’s heartbeat" : "Pause \(name)’s heartbeat") { Task { await store.setPaused(!paused) } }
      button("Plan now", symbol: "arrow.clockwise", working: store.pending == .run, busyTitle: "Planning…", id: "heartbeat.run", label: "Plan now, \(name)") { Task { await store.runNow() } }
    }
    .listRowSeparator(.hidden)
  }

  private func button(_ title: String, symbol: String, working: Bool, busyTitle: String?, id: String, label: String, run: @escaping () -> Void) -> some View {
    Button {
      Haptics.play(.tap)
      run()
    } label: {
      HStack(spacing: 6) {
        if working { ProgressView().controlSize(.small) } else { Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).accessibilityHidden(true) }
        Text(working ? busyTitle ?? title : title).lineLimit(1).minimumScaleFactor(0.8)
      }
      .font(Typography.meta.weight(.medium))
      .foregroundStyle(Palette.foreground)
      .frame(maxWidth: .infinity, minHeight: CardLayout.isPhone ? 44 : 28)
      .background(Palette.accent, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
      .contentShape(Rectangle())
    }
    .buttonStyle(.borderless)
    .disabled(!store.canChange)
    .accessibilityLabel(label)
    .accessibilityIdentifier(id)
  }

  private func undo(_ change: PreferenceAuditRow, zone: TimeZone) -> some View {
    ProfileRow(label: "Another bot changed this rhythm", help: change.created.map { BotHeartbeat.when($0, zone: zone) }) {
      Button {
        Haptics.play(.tap)
        Task { await store.undoRhythm() }
      } label: {
        Text(store.pending == .undo ? "Undoing…" : "Undo").font(Typography.meta.weight(.semibold)).foregroundStyle(Palette.primary).lineLimit(1)
          .frame(minWidth: 44, minHeight: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
      }
      .buttonStyle(.borderless)
      .disabled(!store.canChange)
      .accessibilityLabel("Undo the rhythm change for \(name)")
      .accessibilityIdentifier("heartbeat.undo")
    }
  }

  @ViewBuilder private func quiet(_ heartbeat: BotHeartbeat) -> some View {
    let windows = heartbeat.quietWindows
    ProfileRow(label: "Extra quiet windows", help: windows.isEmpty ? "Follows workspace quiet hours only" : nil) {
      Button {
        Haptics.play(.tap)
        adding = true
      } label: {
        Label("Add", systemImage: "plus").font(Typography.meta.weight(.medium)).foregroundStyle(Palette.primary).lineLimit(1)
          .frame(minWidth: 44, minHeight: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
      }
      .buttonStyle(.borderless)
      .disabled(!store.canChange)
      .accessibilityLabel("Add a quiet window for \(name)")
      .accessibilityIdentifier("heartbeat.addWindow")
    }
    .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
    .sheet(isPresented: $adding) {
      QuietWindowSheet(title: "Add quiet window", description: "\(name) checks in less during this time, on top of your workspace quiet hours.", problem: { store.problem }) { window in
        await store.setQuietWindows(windows + [window], replacing: windows) == .done
      }
    }
    ForEach(Array(windows.enumerated()), id: \.offset) { index, window in
      HStack(spacing: 8) {
        Image(systemName: "moon.zzz").font(.system(size: 12)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        Text(window.words).font(Typography.meta).foregroundStyle(Palette.foreground).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 8)
        Button {
          Haptics.play(.tap)
          var kept = windows
          kept.remove(at: index)
          Task { await store.setQuietWindows(kept, replacing: windows) }
        } label: {
          Image(systemName: "xmark.circle.fill").font(.system(size: 16)).foregroundStyle(Palette.muted)
            .frame(minWidth: 44, minHeight: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .disabled(!store.canChange)
        .accessibilityLabel("Remove \(window.words)")
        .accessibilityIdentifier("heartbeat.removeWindow.\(index)")
      }
      .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
    }
    if let set = heartbeat.botQuietWindows, !set.isEmpty {
      ProfileRow(label: "Bot-set quiet windows", help: set.map(\.words).joined(separator: " · "))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("heartbeat.botWindows")
    }
  }

  static func ago(_ date: Date) -> String {
    let age = LibraryFile.age(date)
    return age == "now" ? "Just now" : "\(age) ago"
  }
}
