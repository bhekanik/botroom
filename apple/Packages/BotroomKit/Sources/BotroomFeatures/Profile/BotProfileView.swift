import BotroomContract
import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct BotProfileView: View {
  let bot: RosterBot
  let room: RoomStore
  @Bindable var route: ProfileRoute
  let close: () -> Void
  var onNavigateAway: (() -> Void)? = nil
  var onOpenSettings: ((SettingsPlace) -> Void)? = nil
  var topClearance: CGFloat = 12
  @State private var sheet: Sheet?
  @State private var settingsRoute = SettingsRoute()
  @State private var pendingSettings: SettingsPlace?
  @State private var memorySheet: MemorySheet?
  @State private var librarySheet: LibrarySheet?
  @State private var workSheet: WorkSheet?
  @State private var webhookSheet: WebhookModal?
  @State private var computerSheet: ComputerSheet?
  @State private var outputs = OutputDesk()
  @State private var preview: URL?
  @State private var saving: OpenedFile?
  @State private var draft: FaceSpec?
  @State private var editing: Editing?
  @State private var muteFailure: MuteFailure?
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.openURL) private var openURL

  private enum Sheet: String, Identifiable {
    case instructions, model, share, mentions, clear, delete, permissions, skills, voice, activity
    var id: String { rawValue }
  }
  private struct Editing: Identifiable {
    let opened: BotProfileSnapshot
    let before: FaceSpec
    let id = UUID()
  }

  private var store: BotProfileStore { room.botProfiles.store(forBot: bot.id) }
  private var memory: BotMemoryStore { room.botProfiles.memory(forBot: bot.id) }
  private var library: BotLibraryStore { room.botProfiles.library(forBot: bot.id) }
  private var work: BotWorkStore { room.botProfiles.work(forBot: bot.id) }
  private var webhooks: BotWebhooksStore { room.botProfiles.webhooks(forBot: bot.id) }
  private var heartbeat: BotHeartbeatStore { room.botProfiles.heartbeat(forBot: bot.id) }
  private var requests: BotRequestsStore { room.botProfiles.requests(forBot: bot.id) }
  private var computer: BotComputerStore { room.botProfiles.computer(forBot: bot.id) }
  private var name: String { store.bot?.name ?? bot.name }
  private var saved: FaceSpec {
    var shown = bot
    if let face = store.bot?.face { shown.face = face }
    return RosterFace.spec(for: shown)
  }
  private var mine: Bool { store.value?.mine == true }

  var body: some View {
    layout
      .modifier(SettingsLinkRouter(room: room, route: settingsRoute, openSettings: onOpenSettings == nil ? nil : { openSettings($0) }))
      .background(Palette.background)
      #if os(iOS)
      .safeAreaInset(edge: .top, spacing: 0) { ConnectionLine(room: room) }
      #endif
      .safeAreaInset(edge: .bottom, spacing: 0) { notice }
      .task(id: bot.id) { await store.watch() }
      .task(id: TabVisit(bot: bot.id, tab: route.tab, shown: route.tab != .computer || scenePhase != .background)) {
        switch route.tab {
        case .details: break
        case .work: await work.watch()
        case .memory: await memory.watch()
        case .library: await library.watch()
        case .computer: if scenePhase != .background { await computer.watch() }
        case .trust: await room.safety.trust(forBot: bot.id).watch()
        }
      }
      .task(id: HeartbeatVisit(bot: bot.id, shown: route.tab == .details && mine)) {
        if route.tab == .details, mine { await heartbeat.watch() }
      }
      .task(id: TabVisit(bot: bot.id, tab: route.tab, shown: true)) {
        if route.tab == .work { await webhooks.watch() }
      }
      .task(id: TabVisit(bot: bot.id, tab: route.tab, shown: true)) {
        if route.tab == .work { await requests.watch() }
        if route.tab == .trust { await room.safety.trust.watch() }
      }
      .onChange(of: room.safety.trust.settledLate) { _, change in if change != nil, route.tab == .trust { room.safety.trust.acknowledgeSettled() } }
      .sheet(item: $memorySheet) { MemorySheetView(sheet: $0, name: name, store: memory) }
      .sheet(item: $librarySheet) { LibrarySheetView(sheet: $0, name: name, store: library) }
      .sheet(item: $workSheet) { WorkSheetView(sheet: $0, name: name, store: work, zone: work.value?.workspaceZone) }
      .sheet(item: $webhookSheet) { WebhookModalView(modal: $0, name: name, store: webhooks) }
      .computerSheets($computerSheet, name: name, store: computer, address: room.profile.address)
      .opensOutputs(outputs, bot: bot, room: room)
      .previewsFile($preview)
      .savesFile($saving) { route.tab == .memory ? memory.say($0) : library.say($0) }
      .sheet(item: $sheet, onDismiss: {
        if let place = pendingSettings {
          pendingSettings = nil
          deliverSettings(place)
        }
      }, content: sheetContent)
      #if os(iOS)
      .sheet(item: $editing, onDismiss: { draft = nil }) { editor($0) }
      #else
      .onExitCommand(perform: close)
      #endif
      .onChange(of: draft) { _, now in if now == nil { editing = nil } }
      .onChange(of: bot.id) { draft = nil; editing = nil; sheet = nil; pendingSettings = nil; memorySheet = nil; librarySheet = nil; workSheet = nil; webhookSheet = nil; computerSheet = nil; outputs.opened = nil; preview = nil; saving = nil; muteFailure = nil }
      .alert(Copy.muteFailed(name),
             isPresented: Binding(get: { muteFailure?.botId == bot.id }, set: { if !$0 { muteFailure = nil } }),
             presenting: muteFailure) { failure in
        Button(Copy.tryAgain) { mute(failure.muted) }
        Button(Copy.cancel, role: .cancel) {}
      } message: { failure in
        Text(failure.reason)
      }
  }

  @ViewBuilder private var layout: some View {
    #if os(iOS)
    form.contentMargins(.top, 0, for: .scrollContent)
    #else
    VStack(spacing: 4) {
      header.padding(.horizontal, 20).padding(.top, topClearance)
      ProfileTabRow(tab: $route.tab).padding(.horizontal, 12)
      form
    }
    #endif
  }

  private var form: some View {
    Form {
      ProfileRows {
        #if os(iOS)
        Section { VStack(spacing: 4) { header; ProfileTabRow(tab: $route.tab) } }
          .listRowBackground(Color.clear)
          .listRowSeparator(.hidden)
          .listRowInsets(EdgeInsets())
        #endif
        switch route.tab {
        case .details: details
        case .memory: MemoryTab(botId: bot.id, name: name, room: room, store: memory, sheet: $memorySheet, export: $saving, close: close).id(bot.id)
        case .work: WorkTab(bot: bot, name: name, room: room, store: work, webhooks: webhooks, requests: requests, address: room.profile.address, sheet: $workSheet, webhookSheet: $webhookSheet, openCard: openCard, openGroup: { openGroup($0, card: $1) }).id(bot.id)
        case .library:
          LibraryTab(bot: bot, name: name, room: room, store: library, desk: outputs, sheet: $librarySheet, preview: $preview, saving: $saving, close: close, openGroup: { openGroup($0, card: nil) }).id(bot.id)
        case .computer: ComputerTab(bot: bot, name: name, store: computer, address: room.profile.address, sheet: $computerSheet).id(bot.id)
        case .trust: TrustTab(bot: bot, name: name, room: room, openPermissions: { sheet = .permissions }).id(bot.id)
        }
      }
    }
    .groupForm()
  }

  @ViewBuilder private var details: some View {
    if let problem = store.readError, !store.fresh {
      Section {
        Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive)
        Button("Check again") { Task { await store.refresh() } }.foregroundStyle(Palette.primary).disabled(store.busy)
          .accessibilityIdentifier("profile.retry")
      }
    }
    overviewStrip
    if let value = store.value, let profile = value.bot {
      about(value, profile)
    } else if store.readError == nil {
      Section { ProfileSkeleton() }
    }
    if mine { HeartbeatSection(store: heartbeat, name: name) }
    notificationsSection
    activitySection
    if mine, store.bot != nil { danger }
  }

  private var overviewStrip: some View {
    let sections = RequestSections(room.attention.snapshot, botId: bot.id, botName: name, list: requests.list)
    let waitingCount = sections.sections.reduce(0) { $0 + RequestSections.count($1.section, $1.rows) }
    let openWork = work.value?.items.count ?? store.value?.workCount
    let workSummary = waitingCount > 0 ? "\(waitingCount) waiting" : openWork.map { $0 > 0 ? "\($0) open" : "Clear" } ?? "View"
    let notesCount = memory.value?.notes.count ?? store.value?.noteCount
    let memorySummary = notesCount.map { $0 == 1 ? "1 note" : $0 > 1 ? "\($0) notes" : "Empty" } ?? "View"
    let active = room.botComputers[bot.id]?.isActive ?? computer.value.map { !$0.active.isEmpty }
    let computerLive = active == true
    let computerSummary = active.map { $0 ? "Live" : "Idle" } ?? "View"
    return Section {
      HStack(spacing: 0) {
        overviewCell(title: "Work", value: workSummary, icon: waitingCount > 0 ? "clock.fill" : openWork == 0 ? "checkmark.circle" : "list.bullet", accent: waitingCount > 0) {
          route.tab = .work
        }
        Divider().frame(height: 30)
        overviewCell(title: "Memory", value: memorySummary, icon: "brain", accent: false) {
          route.tab = .memory
        }
        Divider().frame(height: 30)
        overviewCell(title: "Computer", value: computerSummary, icon: "desktopcomputer", accent: false, liveDot: computerLive) {
          route.tab = .computer
        }
      }
      .padding(.vertical, 2)
    }
  }

  private func overviewCell(title: String, value: String, icon: String, accent: Bool, liveDot: Bool = false, action: @escaping () -> Void) -> some View {
    Button {
      Haptics.play(.tap)
      action()
    } label: {
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 4) {
          Image(systemName: icon)
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(accent ? Palette.rosterInput : Palette.muted)
            .accessibilityHidden(true)
          Text(title).font(Typography.caption).foregroundStyle(Palette.muted)
        }
        HStack(spacing: 5) {
          if liveDot {
            Circle().fill(Color.green).frame(width: 6, height: 6).accessibilityHidden(true)
          }
          Text(value)
            .font(Typography.meta.weight(.semibold))
            .foregroundStyle(accent ? Palette.rosterInput : Palette.foreground)
            .lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 8)
      .padding(.vertical, 4)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  @ViewBuilder private var notificationsSection: some View {
    let currentBot = room.bots.first(where: { $0.id == bot.id }) ?? bot
    if let muted = currentBot.notificationsMuted {
      Section {
        Toggle(Copy.notifications, isOn: Binding(get: { !muted }, set: { mute(!$0) }))
          .font(Typography.body)
          .disabled(room.connection == .offline)
          .accessibilityIdentifier("profile.notifications")
      } header: {
        Text("Notifications")
      } footer: {
        Text(Copy.mutedBotsStillShow).font(Typography.meta).foregroundStyle(Palette.muted)
      }
    }
  }

  private var activitySection: some View {
    Section("Activity") {
      Button {
        Haptics.play(.tap)
        sheet = .activity
      } label: {
        ProfileRow(label: "Activity & logs", help: "Deliveries, past requests, calls, and meetings") {
          ProfileChevron()
        }
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
      .accessibilityIdentifier("profile.activity")
    }
  }

  private var skillsLine: String {
    let page = room.skills(forBot: bot.id).page
    if let skills = page.value?.skills {
      let enabled = skills.filter(\.enabled)
      if enabled.isEmpty { return "None enabled" }
      let shown = enabled.prefix(2).map(\.name).joined(separator: ", ")
      let extra = enabled.count - min(enabled.count, 2)
      return extra > 0 ? "\(shown) +\(extra)" : shown
    }
    return page.pageError == nil ? "Loading…" : "Couldn’t load skills"
  }

  private struct TabVisit: Hashable { let bot: String; let tab: ProfileTab; let shown: Bool }
  private struct HeartbeatVisit: Hashable { let bot: String; let shown: Bool }

  private func openCard(_ card: String) {
    guard let anchor = ConversationAnchor(card: card) else { return }
    if let onNavigateAway {
      onNavigateAway()
    } else {
      #if os(iOS)
      close()
      #endif
    }
    room.arrive(botId: bot.id, at: anchor)
  }

  private func openGroup(_ id: String, card: String?) {
    var parts = URLComponents(url: room.profile.address.url("/g/\(id)"), resolvingAgainstBaseURL: false)
    if let card { parts?.queryItems = [URLQueryItem(name: "card", value: card)] }
    guard let url = parts?.url else { return }
    if let onNavigateAway {
      onNavigateAway()
    } else {
      #if os(iOS)
      close()
      #endif
    }
    openURL(url)
  }

  private func deliverSettings(_ place: SettingsPlace) {
    if let onOpenSettings {
      onOpenSettings(place)
    } else {
      settingsRoute.place = place
    }
  }

  private func openSettings(_ place: SettingsPlace) {
    if sheet != nil {
      pendingSettings = place
      sheet = nil
    } else {
      deliverSettings(place)
    }
  }

  @ViewBuilder private var notice: some View {
    switch route.tab {
    case .details:
      ProfileNoticeBar(store: store)
    case .work:
      WorkNoticeBar(store: work)
      if let words = webhooks.notice { TabNotice(words: words) { webhooks.dismissNotice() } }
    case .computer: if let words = computer.notice { TabNotice(words: words) { computer.dismissNotice() } }
    case .memory: if let words = memory.notice { TabNotice(words: words) { memory.dismissNotice() } }
    case .library: if let words = library.notice { TabNotice(words: words) { library.dismissNotice() } }
    case .trust: if let words = room.safety.trust.notice { TabNotice(words: words) { room.safety.trust.dismissNotice() } }
    }
  }

  private var header: some View {
    let activityState = bot.activity?.state ?? "idle"
    let dotColor: Color =
      activityState == "failed"
        ? Palette.destructive
        : activityState == "waiting"
          ? Palette.rosterInput
          : (activityState == "working" || activityState == "thinking" || activityState == "running")
            ? Color.green
            : Palette.muted.opacity(0.5)
    return VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .center, spacing: 12) {
        face
        VStack(alignment: .leading, spacing: 2) {
          BotNameHeader(name: name, store: store).id(bot.id)
          HStack(spacing: 6) {
            Circle().fill(dotColor).frame(width: 6, height: 6).accessibilityHidden(true)
            Text(status)
              .font(Typography.meta)
              .foregroundStyle(activityState == "failed" ? Palette.destructive : Palette.muted)
              .lineLimit(1)
              .accessibilityIdentifier("profile.status")
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        #if os(macOS)
        if canShare {
          Button {
            Haptics.play(.tap)
            sheet = .share
          } label: {
            Image(systemName: "square.and.arrow.up")
              .font(.system(size: 13, weight: .medium))
              .frame(width: 30, height: 30)
              .contentShape(Rectangle())
          }
          .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 28))
          .foregroundStyle(Palette.muted)
          .accessibilityLabel("Share")
          .accessibilityIdentifier("profile.share")
        }
        #endif
      }
      ForEach([BotProfileTarget.face, .name], id: \.self) { target in
        if target == .face, draft == nil, let problem = store.problem(for: target) { ProfileProblemText(problem) }
      }
      MentionsPill(store: store) { sheet = .mentions }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.vertical, 6)
  }

  var canShare: Bool { mine && store.bot?.access != nil }

  private var status: String {
    if let label = bot.activity?.label, !label.isEmpty { return label }
    return Copy.activityState(bot.activity?.state ?? "idle")
  }

  @ViewBuilder private var face: some View {
    let shown = FacePreview(spec: draft ?? saved, label: "\(name), \(status)", size: 52, activity: ActivityState(server: bot.activity?.state), cycles: draft != nil)
    if store.value?.canEditFace == true {
      Button {
        Haptics.play(.tap)
        editFace()
      } label: {
        shown
          .overlay(alignment: .bottomTrailing) {
            Image(systemName: "pencil")
              .font(.system(size: 10, weight: .semibold))
              .foregroundStyle(Palette.muted)
              .frame(width: 22, height: 22)
              .background(Palette.background, in: Circle())
              .overlay { Circle().strokeBorder(Palette.border, lineWidth: 1) }
              .accessibilityHidden(true)
          }
          .contentShape(Rectangle())
      }
        .buttonStyle(TactilePressStyle(scale: 0.95, hoverCornerRadius: 20, hoverOpacity: 0.45))
        .accessibilityLabel("Edit \(name)’s face")
        .accessibilityIdentifier("profile.face")
        #if os(macOS)
        .popover(item: $editing, arrowEdge: .bottom) { editor($0) }
        #endif
    } else {
      shown
    }
  }

  private func editFace() {
    guard let value = store.value else { return }
    store.clearProblem(.face)
    draft = saved
    editing = Editing(opened: value, before: saved)
  }

  private func editor(_ editing: Editing) -> some View {
    FaceEditor(botId: bot.id, name: name, store: store, opened: editing.opened, before: editing.before, draft: $draft)
      .onDisappear { draft = nil }
  }

  @ViewBuilder private func about(_ value: BotProfileSnapshot, _ profile: BotProfile) -> some View {
    let currentBot = room.bots.first(where: { $0.id == bot.id }) ?? bot
    Section {
      Button {
        Haptics.play(.tap)
        sheet = .instructions
      } label: {
        ProfileRow(label: "Instructions", help: Self.opening(profile.instructions) ?? "Not set", problem: sheet == nil ? store.problem(for: .instructions) : nil) { ProfileChevron() }
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
      .accessibilityIdentifier("profile.instructions")
      SetupResumeRow(bot: bot, name: name, room: room, close: close)
    }
    Section("Configuration") {
      ForEach(profile.formerNames, id: \.self) { former(_: $0, value) }
      model(value, profile)
      Button {
        Haptics.play(.tap)
        sheet = .voice
      } label: {
        ProfileRow(label: "Voice") {
          HStack(spacing: 6) {
            Text(BotVoiceCatalog.label(for: currentBot.voice))
              .font(Typography.meta)
              .foregroundStyle(Palette.muted)
              .lineLimit(1)
            ProfileChevron()
          }
        }
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
      .accessibilityIdentifier("profile.voice")
      Button {
        Haptics.play(.tap)
        sheet = .skills
      } label: { ProfileRow(label: "Skills", help: skillsLine) { ProfileChevron() } }
        .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
        .task { await room.skills(forBot: bot.id).page.watch() }
        .accessibilityIdentifier("profile.skills")
    }
  }

  static func opening(_ text: String) -> String? {
    let lines = text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    return lines.isEmpty ? nil : lines.joined(separator: "\n")
  }

  private func former(_ old: String, _ value: BotProfileSnapshot) -> some View {
    ProfileRow(label: "Formerly: \(old)", help: "Messages to it still arrive here", problem: store.problem(for: .formerName(old))) {
      if value.mine {
        Button(store.pending == .release(old) ? "Releasing…" : "Release old name") {
          Task { await store.save(.release(old), opened: value) }
        }
        .font(Typography.meta)
        .buttonStyle(.plain)
        .foregroundStyle(Palette.primary)
        .disabled(!store.canChange || store.pending != nil)
        .accessibilityLabel("Release old name \(old)")
        .accessibilityIdentifier("profile.release.\(old)")
      }
    }
  }

  @ViewBuilder private func model(_ value: BotProfileSnapshot, _ profile: BotProfile) -> some View {
    let shown = if case .model(let ref) = store.pending { ref } else { profile.model }
    let words = value.models.name(of: shown)
    let help: String? = !value.mine ? ownerOnlyLine(profile) : value.models.models.isEmpty ? "No models to choose from yet. Add one in Models."
      : value.models.sentNote(for: profile.model).map { "Pay per use, from each person’s own key. \($0)" }
    if value.mine && value.models.models.isEmpty {
      Link(destination: room.profile.address.url("/?settings=models")) {
        ProfileRow(label: "Default model", help: help) { Text("Open Models").font(Typography.meta).foregroundStyle(Palette.primary) }
      }
      .buttonStyle(.plain)
    } else if value.mine {
      Button {
        Haptics.play(.tap)
        sheet = .model
      } label: {
        ProfileRow(label: "Default model", help: help, problem: store.problem(for: .model)) {
          HStack(spacing: 6) {
            Text(words).font(Typography.meta).foregroundStyle(Palette.muted).multilineTextAlignment(.trailing)
            ProfileChevron()
          }
        }
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
      .disabled(store.pending != nil)
      .accessibilityIdentifier("profile.model")
    } else {
      ProfileRow(label: "Default model", help: help) { Text(words).font(Typography.meta).foregroundStyle(Palette.muted) }
    }
  }

  private func mute(_ muted: Bool) {
    let botId = bot.id
    let botName = name
    Task {
      if case .refused(let reason) = await room.setNotificationsMuted(muted, botId: botId) {
        Haptics.play(.error)
        muteFailure = MuteFailure(botId: botId, botName: botName, muted: muted, reason: reason)
      } else {
        Haptics.play(.selection)
      }
    }
  }

  private var danger: some View {
    Section("Danger") {
      Button {
        Haptics.play(.warning)
        sheet = .clear
      } label: {
        ProfileRow(label: "Clear conversation…", help: room.connection == .offline ? "Reconnect to clear a conversation." : nil) { ProfileChevron() }
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
      .disabled(room.connection == .offline)
      .accessibilityIdentifier("profile.clear")
      Button {
        Haptics.play(.warning)
        sheet = .delete
      } label: {
        ProfileRow(label: "Delete this bot", help: "Removes it, its conversations, schedules and saved work. Cannot be undone.", destructive: true) { ProfileChevron() }
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, hoverCornerRadius: 8))
      .accessibilityIdentifier("profile.delete")
    }
  }

  @ViewBuilder private func sheetContent(_ sheet: Sheet) -> some View {
    switch sheet {
    case .instructions:
      if let value = store.value { InstructionsEditor(name: name, store: store, opened: value) }
    case .model:
      if let value = store.value, let profile = value.bot {
        NavigationStack {
          ModelPicker(title: "Default model", entries: value.models.entries(current: [profile.model]), selection: profile.model, canChange: store.canChange) { ref in
            guard let ref, ref != profile.model else { return }
            Task { await store.save(.model(ref), opened: value) }
          }
          #if os(iOS)
          .navigationBarTitleDisplayMode(.inline)
          #endif
          .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { self.sheet = nil } } }
        }
        .profileSheetSize()
      }
    case .share:
      ShareBotView(name: name, face: saved, store: store, web: room.profile.address.url("/?settings=account"))
    case .mentions:
      if let former = store.renamed?.formerName { MentionsView(name: name, formerName: former, store: store) }
    case .clear:
      ClearConversationView(name: name, store: store, connected: room.connection != .offline)
    case .permissions:
      PermissionsSheet(botId: bot.id, name: name, room: room, openSettings: openSettings)
    case .skills:
      BotSkillsSheet(botId: bot.id, name: name, mine: mine, room: room, openSettings: openSettings)
    case .voice:
      BotVoicePicker(botId: bot.id, botName: name, currentVoice: (room.bots.first(where: { $0.id == bot.id }) ?? bot).voice, room: room)
    case .activity:
      BotActivityView(bot: bot, name: name, room: room, openCard: openCard)
    case .delete:
      DeleteBotView(name: name, store: store, deleted: close)
    }
  }
}

struct BotProfilePresentation: ViewModifier {
  let bot: RosterBot
  let room: RoomStore
  let route: ProfileRoute
  @Binding var isPresented: Bool
  @Environment(SettingsRoute.self) private var hostSettings: SettingsRoute?
  @ReducedMotion private var reduceMotion
  #if os(iOS)
  @State private var pendingSettings: SettingsPlace?
  #else
  @Environment(\.toolbarSearch) private var search
  @Environment(\.hostedProfileRoute) private var hostedRoute
  #endif

  func body(content: Content) -> some View {
    #if os(iOS)
    content.sheet(isPresented: $isPresented, onDismiss: {
      if let place = pendingSettings {
        pendingSettings = nil
        hostSettings?.place = place
      }
    }) {
      BotProfileSheet(bot: bot, room: room, route: route, close: { isPresented = false },
                      onOpenSettings: hostSettings == nil ? nil : { place in pendingSettings = place; isPresented = false })
    }
    #else
    if hostedRoute != nil {
      content
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .toolbar {
          ToolbarSpacer(.flexible)
          if let calls = CallCoordinator.installed {
            ToolbarItem { ConversationCallButton(bot: bot, room: room, calls: calls) }
          }
          if let search { ToolbarItem { SearchToolbarButton(open: search.run) } }
          ToolbarItem { BotPanelToggle() }
        }
    } else {
      HStack(spacing: 0) {
        content.frame(maxWidth: .infinity, maxHeight: .infinity)
        if isPresented {
          Divider()
          BotProfileView(bot: bot, room: room, route: route, close: { isPresented = false },
                         onOpenSettings: hostSettings.map { route in { place in route.place = place } },
                         topClearance: 56)
            .frame(width: 340).frame(maxHeight: .infinity)
            .transition(reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
        }
      }
      .animation(reduceMotion ? nil : TactileMotion.snappy, value: isPresented)
      .toolbar {
        ToolbarSpacer(.flexible)
        if let calls = CallCoordinator.installed {
          ToolbarItem { ConversationCallButton(bot: bot, room: room, calls: calls) }
        }
        if let search { ToolbarItem { SearchToolbarButton(open: search.run) } }
        ToolbarItem { BotPanelToggle() }
      }
    }
    #endif
  }
}

#if os(macOS)
struct BotPanelToggle: View {
  @AppStorage(BotPanel.openKey) private var isOpen = false

  var body: some View {
    Button {
      Haptics.play(.soft)
      isOpen.toggle()
    } label: { Label(isOpen ? "Close panel" : "Open panel", systemImage: "sidebar.right") }
      .keyboardShortcut("i", modifiers: [.command, .shift])
      .help(isOpen ? "Close panel" : "Open panel")
      .accessibilityIdentifier("profile.toggle")
  }
}

struct SearchToolbarButton: View {
  let open: @MainActor () -> Void

  var body: some View {
    Button(action: open) { Label(SearchWords.title, systemImage: "magnifyingglass") }
      .help(SearchWords.title)
      .accessibilityIdentifier("home.search")
  }
}

struct ToolbarSearch { let run: @MainActor () -> Void }

extension EnvironmentValues {
  @Entry var toolbarSearch: ToolbarSearch? = nil
  @Entry var hostedProfileRoute: ProfileRoute? = nil
  @Entry var hostedGroupPanel: Binding<Bool>? = nil
}

enum BotPanel { static let openKey = "profile.panelOpen" }
#endif

#if os(iOS)
private struct BotProfileSheet: View {
  let bot: RosterBot
  let room: RoomStore
  let route: ProfileRoute
  let close: () -> Void
  var onOpenSettings: ((SettingsPlace) -> Void)? = nil
  @State private var sharing = false

  private var shown: RosterBot { room.bots.first { $0.id == bot.id } ?? bot }
  private var store: BotProfileStore { room.botProfiles.store(forBot: bot.id) }

  var body: some View {
    NavigationStack {
      BotProfileView(bot: shown, room: room, route: route, close: close, onOpenSettings: onOpenSettings)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(action: close) { Image(systemName: "xmark") }
              .accessibilityLabel("Close")
              .accessibilityIdentifier("profile.close")
          }
          if store.value?.mine == true, store.bot?.access != nil {
            ToolbarItem(placement: .primaryAction) { Button("Share") { sharing = true }.accessibilityIdentifier("profile.share") }
          }
        }
        .sheet(isPresented: $sharing) {
          ShareBotView(name: store.bot?.name ?? shown.name, face: RosterFace.spec(for: shown), store: store, web: room.profile.address.url("/?settings=account"))
        }
    }
    .presentationDetents([.fraction(0.9)])
    .presentationDragIndicator(.visible)
  }
}
#endif
