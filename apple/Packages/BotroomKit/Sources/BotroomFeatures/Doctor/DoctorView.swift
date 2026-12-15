import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
#if os(macOS)
import AppKit
#endif

struct DoctorView: View {
  let room: RoomStore
  @State private var filter = DoctorFilter.all
  @State private var opened: DoctorCase?
  @State private var nightly: NightlyDraft?
  @AppStorage(DoctorSeen.key) private var seen = 0.0

  private var store: DoctorStore { room.services.doctor }
  private var page: ServicePage<DoctorOverview> { store.page(filter) }
  private var zone: String? { room.timeZone?.identifier }
  private var idle: Bool { page.canChange && page.pending == nil }

  struct NightlyDraft: Equatable { let opened: DoctorOverview.Nightly; var time: Date }

  var body: some View {
    TimelineView(.periodic(from: .now, by: 30)) { context in content(context.date) }
      .navigationTitle("Doctor")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .task { await room.services.tools.workspace.watch() }
      .task(id: filter) { await page.watch() }
      .onChange(of: page.value) { Task { await store.reload(filter) } }
      .onChange(of: room.services.workspace?.doctor?.lastGaveUpAt, initial: true) { _, at in if let at, at > seen { seen = at } }
      .sheet(item: $opened) { DoctorCaseSheet(room: room, item: $0) }
  }

  private func content(_ now: Date) -> some View {
    Form {
      if let value = page.value {
        head(value, now)
        Section(value.summaryTitle) {
          DoctorCounts(counts: value.counts)
        }
      } else if page.pageError == nil {
        Section { ServiceWords(title: "Doctor", help: "Checking…") }
      } else {
        Section { ServiceLoad(page: page, title: "Doctor", failed: "The doctor didn’t load") }
      }
      Section {
        Picker("Show", selection: $filter) { ForEach(DoctorFilter.allCases) { Text($0.label).tag($0) } }
          .pickerStyle(.menu)
          .accessibilityIdentifier("doctor.filter")
        if page.value != nil { cases(now) }
      } header: {
        Text("Cases")
      }
      if let value = page.value, !value.audit.isEmpty || value.keeps != nil {
        Section {
          ForEach(value.audit) { row in LabeledContent(row.words, value: row.age(now: now)) }
        } header: {
          Text("Changes")
        } footer: {
          if let keeps = value.keeps { ModelsFootnote(lines: [.init(text: keeps)]) }
        }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
  }

  private func head(_ value: DoctorOverview, _ now: Date) -> some View {
    Section {
      Toggle(isOn: Binding(get: { value.enabled }, set: { on in Task { await store.turn(on, filter: filter) } })) {
        ServiceWords(title: "Retry failed replies automatically", help: value.heartbeatLine(zone: zone, now: now))
      }
      .disabled(!idle)
      .accessibilityIdentifier("doctor.enabled")
      ServiceOutcome(page: page, keys: [DoctorStore.Key.enabled])
      ServiceActions {
        Button(store.running ? "Checking…" : "Run now") { Task { await store.runNow(filter: filter) } }.disabled(store.running || !page.fresh).accessibilityIdentifier("doctor.run")
      }
      if let words = store.ranNow { Text(words).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("doctor.ran") }
      ServiceProblem(message: store.runProblem)
      if let plan = value.nightly { night(plan, now) }
    }
  }

  @ViewBuilder private func night(_ plan: DoctorOverview.Nightly, _ now: Date) -> some View {
    DatePicker("Nightly checkup", selection: Binding(get: { nightly?.time ?? DoctorClock.date(plan.time) }, set: { nightly = NightlyDraft(opened: nightly?.opened ?? plan, time: $0) }), displayedComponents: .hourAndMinute)
      .environment(\.timeZone, DoctorClock.zone)
      .disabled(!idle)
      .accessibilityIdentifier("doctor.nightly")
    if let draft = nightly, DoctorClock.text(draft.time) != plan.time {
      ServiceActions {
        Button(page.pending == DoctorStore.Key.nightly ? "Saving…" : "Save") { save(draft) }.disabled(!idle).accessibilityIdentifier("doctor.nightly.save")
        Button(Copy.cancel) { nightly = nil }.disabled(!idle)
      }
    }
    if let note = plan.note(zone: zone, now: now) { Text(note).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    if plan.needsTimezone {
      SettingsPageLink { TimezoneSettingsView(settings: room.timezonePreference) } label: {
        ServiceWords(title: "Set the workspace timezone", help: "To run the nightly checkup")
      }
    }
    ServiceOutcome(page: page, keys: [DoctorStore.Key.nightly])
  }

  private func save(_ draft: NightlyDraft) {
    Task {
      if await store.setNightly(DoctorClock.text(draft.time), from: draft.opened, filter: filter) {
        nightly = nil
      }
    }
  }

  @ViewBuilder private func cases(_ now: Date) -> some View {
    let cases = store.cases(filter)
    if cases.isEmpty {
      ServiceWords(title: filter == .all ? "No failed replies to heal yet" : "Nothing here",
                   help: filter == .all ? "When a reply fails for a reason that clears up, Botroom retries it and it shows up here." : "No case has this status in the last 7 days.")
        .accessibilityIdentifier("doctor.empty")
    }
    ForEach(cases) { item in
      Button { opened = item } label: { DoctorCaseRow(room: room, item: item, zone: zone, now: now) }
        .buttonStyle(.plain)
        .accessibilityIdentifier("doctor.case.\(item.id)")
    }
    if store.hasMore(filter) {
      let more = store.more[filter]
      if more?.failed == true { ServiceProblem(message: "Couldn’t load more cases.") }
      Button(more?.loading == true ? "Loading…" : more?.failed == true ? "Try again" : "Show more") { Task { await store.loadMore(filter) } }
        .foregroundStyle(Palette.primary)
        .disabled(more?.loading == true)
        .accessibilityIdentifier("doctor.more")
    }
  }
}

private struct DoctorCounts: View {
  let counts: [(label: String, value: Int)]
  @Environment(\.dynamicTypeSize) private var size

  #if os(macOS)
  private static let columns = 4
  #else
  private static let columns = 2
  #endif

  var body: some View {
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), alignment: .leading), count: size.isAccessibilitySize ? 1 : Self.columns), alignment: .leading, spacing: 12) {
      ForEach(counts, id: \.label) { count in
        VStack(alignment: .leading, spacing: 0) {
          Text("\(count.value)").font(.title3.weight(.semibold)).monospacedDigit()
          Text(count.label).font(.footnote).foregroundStyle(Palette.muted)
        }
        .accessibilityElement(children: .combine)
      }
    }
  }
}

enum DoctorSeen { static let key = "doctor.seen" }

enum DoctorClock {
  static let zone = TimeZone(identifier: "UTC")!

  static func date(_ text: String) -> Date {
    let parts = text.split(separator: ":").compactMap { Double($0) }
    return Date(timeIntervalSince1970: parts.count == 2 ? parts[0] * 3600 + parts[1] * 60 : 0)
  }

  static func text(_ date: Date) -> String {
    let minutes = Int(date.timeIntervalSince1970 / 60) % 1440
    return String(format: "%02d:%02d", (minutes + 1440) % 1440 / 60, (minutes + 1440) % 60)
  }
}

private struct DoctorCaseRow: View {
  let room: RoomStore
  let item: DoctorCase
  let zone: String?
  let now: Date

  var body: some View {
    HStack(alignment: .center, spacing: 10) {
      face.accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(item.title).foregroundStyle(Palette.foreground)
        Text(item.line).font(.footnote).foregroundStyle(Palette.muted)
        Text("\(Text(item.statusWords).foregroundStyle(item.gaveUp ? Palette.destructive : Palette.foreground)) · \(item.detail(zone: zone, now: now))").font(.footnote).foregroundStyle(Palette.muted)
      }
      .multilineTextAlignment(.leading)
      .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
      ProfileChevron()
    }
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }

  @ViewBuilder private var face: some View {
    if let bot = room.bots.first(where: { $0.id == item.bot?.id }) {
      RosterFace(bot: bot, size: 32)
    } else {
      BotFace(spec: item.bot?.faceData.flatMap { try? JSONDecoder().decode(FaceSpec.self, from: $0) } ?? FaceSeed.face(for: item.bot?.id ?? item.id), size: 32,
              activity: ActivityState(server: nil), seed: item.bot?.id ?? item.id)
    }
  }
}

private struct DoctorCaseSheet: View {
  let room: RoomStore
  let item: DoctorCase
  @Environment(\.dismiss) private var dismiss
  @Environment(NotificationCoordinator.self) private var notifications: NotificationCoordinator?
  #if os(macOS)
  @Environment(\.openWindow) private var openWindow
  #endif

  @ViewBuilder private var openChat: some View {
    if let chat = shown.chat {
      Group {
        if let notifications, room.bots.contains(where: { $0.id == chat.botId }), room.chatIds[chat.botId].map({ $0 == chat.id }) ?? true {
          Button("Open chat") {
            dismiss()
            notifications.pendingLink = .conversation(botId: chat.botId, chatId: chat.id, card: nil)
            #if os(macOS)
            NSApp.activate()
            openWindow(id: MainWindow.id)
            #endif
          }
          .buttonStyle(GroupButtonStyle())
          .accessibilityIdentifier("doctor.case.open")
        } else {
          WebLink(words: "Open chat", url: room.profile.address.url("/b/\(chat.botId)/c/\(chat.id)"))
        }
      }
      .padding(.horizontal, 16).padding(.vertical, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(.bar)
    }
  }

  private var page: ServicePage<DoctorCaseDetail> { room.services.doctor.detail(item.id) }
  private var shown: DoctorCase { page.value?.case ?? item }
  private var zone: String? { room.timeZone?.identifier }

  var body: some View {
    NavigationStack {
      Form {
        Section { Text(shown.sheetLine).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("doctor.case.line") }
        if let value = page.value {
          Section("Timeline") {
            ForEach(value.events) { event in
              HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(event.time(zone: zone)).font(.footnote).monospacedDigit().foregroundStyle(Palette.muted)
                Text(value.words(event, zone: zone)).font(.footnote).fixedSize(horizontal: false, vertical: true)
              }
              .accessibilityElement(children: .combine)
            }
          }
        } else {
          Section { ServiceLoad(page: page, title: "Timeline", failed: "The timeline didn’t load") }
        }
      }
      .formStyle(.grouped)
      .navigationTitle(shown.title)
      .safeAreaInset(edge: .bottom, spacing: 0) { openChat }
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("doctor.case.done") } }
    }
    .foregroundStyle(Palette.foreground)
    .task { await page.watch() }
    #if os(macOS)
    .frame(width: 460, height: 480)
    #else
    .presentationDetents([.medium, .large])
    .presentationBackground(Palette.background)
    #endif
  }
}
