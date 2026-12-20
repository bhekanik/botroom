import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
import TipKit
#if os(macOS)
import AppKit
#endif

enum RoomSelection: Hashable { case bot(String), group(String) }

struct HomeView: View {
  @Bindable var store: AccountStore
  let profile: ConnectionProfile
  let rooms: RoomHub
  @State private var showSettings = false
  @State private var showNewBot = false
  @State private var seedingDefaultPA = false
  @State private var attemptedDefaultPA = false
  @State private var selection: RoomSelection?
  @State private var path: [RoomSelection] = []
  @State private var pinFailure: PinFailure?
  @State private var muteFailure: MuteFailure?
  @State private var hold: RosterHold?
  @State private var pinAreaWidth: CGFloat = 0
  @ScaledMetric(relativeTo: .body) private var portraitWidth: CGFloat = HomeView.minimumPortraitWidth
  @Environment(\.dynamicTypeSize) private var rosterTextSize
  @State private var searching = false
  @State private var player = MessageReadAloud()
  @State private var panels = PanelRequests()
  @State private var settingsRoute = SettingsRoute()
  @AppStorage(AppearancePreference.storageKey) private var appearance = AppearancePreference.system
  @Environment(\.colorScheme) private var scheme
  #if os(iOS)
  @State private var afterSearch: (() -> Void)?
  @State private var roomOpen = false
  #else
  @Environment(\.openSettings) private var openSettings
  @Environment(MacSettingsSelection.self) private var settingsSelection: MacSettingsSelection?
  @Environment(\.openWindow) private var openWindow
  @AppStorage(BotPanel.openKey) private var panelOpen = false
  @State private var profileRoute = ProfileRoute()
  @State private var groupPanelOpen = false
  @State private var returnFocus: NSView?
  @State private var showShortcuts = false
  #endif
  @Environment(\.openURL) private var openURL
  @ReducedMotion private var reduceMotion
  #if os(macOS)
  @AppStorage("conversation.textSize") private var conversationTextSize = ConversationTextSize.normal
  @SceneStorage("home.selectedBotId") private var restoredBotId = ""
  #endif
  @Environment(\.scenePhase) private var scenePhase
  @Environment(NotificationCoordinator.self) private var notifications: NotificationCoordinator?
  @Environment(CallCoordinator.self) private var envCalls: CallCoordinator?

  private var activeCalls: CallCoordinator? { envCalls ?? CallCoordinator.installed }

  var body: some View {
    Group {
      if let room {
        content(room)
          .modifier(LinksInApp(opener: opener(room)))
          .opensSettings(room, route: settingsRoute)
          .onChange(of: room.appConnectionsAsked) { settingsRoute.place = .appConnections }
          .environment(store)
          .environment(player)
          .environment(panels)
          .environment(\.findInBot, FindInBot(owner: ObjectIdentifier(room)) { openSearch(room, bot: $0) })
          .environment(\.facesPaused, !room.isStreaming)
          .environment(\.faceArrivalEpoch, room.activityEpoch)
      } else {
        Color.clear
      }
    }
    .onChange(of: notifications?.pendingLink) { _, link in
      guard link != nil else { return }
      settingsRoute.place = nil
      #if os(iOS)
      showSettings = false
      #else
      NSApp.activate()
      openWindow(id: MainWindow.id)
      #endif
    }
    .notificationsBridge(room: room, selection: $selection, path: $path)
    .modifier(NewBotPresentation(room: room, isPresented: $showNewBot, selection: $selection, path: $path))
    .groupsBridge(room: room, selection: $selection, path: $path)
    #if DEBUG
    .task(id: room?.hasLoaded) { openFixtureDestination() }
    #endif
    .onChange(of: room.map(ObjectIdentifier.init)) { player.stop() }
    .onChange(of: scenePhase) { _, phase in
      #if os(iOS)
      guard let room else { return }
      Task {
        if phase == .active {
          await room.start()
        } else if phase == .background,
                  room.voicePreferences.voiceMode.state.phase != .speaking,
                  activeCalls?.isCallActive != true {
          await room.stop()
        }
      }
      #endif
    }
    #if os(iOS)
    .onChange(of: room?.voicePreferences.voiceMode.state.phase) { _, phase in
      guard scenePhase == .background, let room, phase != .speaking,
            activeCalls?.isCallActive != true else { return }
      Task { await room.stop() }
    }
    .onChange(of: activeCalls?.isCallActive) { wasActive, isActive in
      guard wasActive == true, isActive == false, scenePhase == .background, let room,
            room.voicePreferences.voiceMode.state.phase != .speaking else { return }
      Task { await room.stop() }
    }
    #endif
    #if os(iOS)
    .sheet(isPresented: $showSettings) {
      NavigationStack {
        SettingsView(store: store, profile: profile, room: room)
          .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { showSettings = false } } }
      }
      .environment(store)
    }
    #endif
  }

  private var room: RoomStore? { rooms.room(for: profile) }

  #if DEBUG
  private func openFixtureDestination() {
    if let room, room.hasLoaded, !searching, let words = FixtureOption.value("search") {
      openSearch(room)
      room.search.query = words
    }
    guard let room, room.hasLoaded, let value = FixtureOption.value("open"), selection == nil, path.isEmpty else { return }
    let target: RoomSelection = .bot(String(value.dropFirst("bot:".count)))
    room.landOnWaiting(target)
    #if os(iOS)
    path = [target]
    #else
    selection = target
    #endif
  }
  #endif

  @ViewBuilder private func content(_ room: RoomStore) -> some View {
    #if os(iOS)
    NavigationStack(path: Binding(get: { path }, set: { next in
      if next.count > path.count, let chosen = next.last { room.landOnWaiting(chosen) }
      path = next
    })) {
      VStack(spacing: 0) {
        ConnectionLine(store: store, room: room)
        roster(room)
      }
      .safeAreaInset(edge: .bottom, spacing: 0) {
        VStack(spacing: 0) {
          if let calls = CallCoordinator.installed {
            ActiveCallBanner(calls: calls, room: room, openBot: { botId in
              let target: RoomSelection = .bot(botId)
              room.landOnWaiting(target)
              path = [target]
            })
          }
          MessagePlaybackBar(player: player)
        }
      }
      .navigationTitle("Botroom")
      .navigationBarTitleDisplayMode(.inline)
      .toolbarTitleMenu { MarkAllReadButton(room: room) }
      .toolbar {
        ToolbarItem(placement: .topBarLeading) { accountControl }
          .sharedBackgroundVisibility(.hidden)
        ToolbarItem(placement: .topBarTrailing) { roomControl }
        ToolbarItemGroup(placement: .bottomBar) {
          newBotButton
          NewGroupButton()
        }
        ToolbarSpacer(.flexible, placement: .bottomBar)
        ToolbarItem(placement: .bottomBar) { searchControl(room) }
      }
      .navigationDestination(for: RoomSelection.self) { selected in
        if case .bot(let botId) = selected, let bot = room.bots.first(where: { $0.id == botId }) {
          ConversationView(bot: bot, room: room, account: store)
            .toolbar(.visible, for: .navigationBar)
        } else if case .group(let id) = selected, let group = room.groups.summaries.first(where: { $0.id == id }) {
          GroupConversationView(group: group, room: room, account: store).id(id)
            .toolbar(.visible, for: .navigationBar)
        } else {
          VStack(spacing: 14) {
            Text("This conversation isn’t available.")
              .font(Typography.body)
              .foregroundStyle(Palette.muted)
              .multilineTextAlignment(.center)
            Button("Go to Botroom") { path = [] }
              .buttonStyle(.borderedProminent)
              .tint(Palette.primary)
              .accessibilityIdentifier("home.goToBotroom")
          }
          .padding(32)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(Palette.background)
          .toolbar(.visible, for: .navigationBar)
        }
      }
    }
    .tint(Palette.foreground)
    .fullScreenCover(isPresented: $roomOpen) {
      RoomScreen(room: room, account: store) { roomOpen = false } open: { openFromRoom(.bot($0), room: room) }
        .environment(\.facesPaused, !room.isStreaming)
        .environment(\.faceArrivalEpoch, room.activityEpoch)
    }
    .background { Button("") { openSearch(room) }.keyboardShortcut("k").opacity(0).accessibilityHidden(true) }
    .sheet(isPresented: $searching, onDismiss: {
      room.search.close()
      afterSearch?()
      afterSearch = nil
    }) {
      SearchSheet(room: room, opener: opener(room), actions: paletteActions(room)) { action in
        afterSearch = action
        searching = false
      } close: {
        searching = false
      }
      .modifier(MotionPreferences())
      .presentationDetents([.large])
      .presentationBackground(Palette.background)
    }
    #else
    NavigationSplitView {
      roster(room)
        .navigationTitle("Botroom")
        .navigationSplitViewColumnWidth(min: 232, ideal: 280, max: 360)
        .safeAreaInset(edge: .bottom) { macAccountRow }
        .toolbar { ToolbarItem { newBotButton } }
        .toolbar { ToolbarItem { NewGroupButton() } }
        .toolbar { ToolbarItem { botListMenu(room) } }
    } detail: {
      Group {
        if case .bot(let id) = selection, let bot = room.bots.first(where: { $0.id == id }) {
          VStack(spacing: 0) {
            ConnectionLine(store: store, room: room)
            ConversationView(bot: bot, room: room, account: store)
              .environment(\.hostedProfileRoute, profileRoute)
              .environment(\.toolbarSearch, ToolbarSearch { openSearch(room) })
              .environment(\.conversationFont, ConversationTextSize.font(for: conversationTextSize))
              .focusedValue(\.conversationTextSize, $conversationTextSize)
          }
        } else if case .group(let id) = selection, let group = room.groups.summaries.first(where: { $0.id == id }) {
          VStack(spacing: 0) {
            ConnectionLine(store: store, room: room)
            GroupConversationView(group: group, room: room).id(id)
              .environment(\.hostedGroupPanel, $groupPanelOpen)
              .environment(\.conversationFont, ConversationTextSize.font(for: conversationTextSize))
              .focusedValue(\.conversationTextSize, $conversationTextSize)
          }
        } else {
          VStack(spacing: 14) {
            ConnectionLine(store: store, room: room)
            macWelcome(room)
            if let calls = CallCoordinator.installed {
              ActiveCallBanner(calls: calls, room: room, openBot: { botId in
                let target: RoomSelection = .bot(botId)
                room.landOnWaiting(target)
                selection = target
              })
            }
            MessagePlaybackBar(player: player)
          }
          .frame(maxWidth: .infinity)
          .background(Palette.background)
        }
      }
      .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
      .toolbar {
        if !showsConversation(room) {
          ToolbarSpacer(.flexible)
          ToolbarItem { searchControl(room) }
        }
      }
    }
    .frame(minWidth: MacWindowMinimum.columnsWidth)
    .inspector(isPresented: macInspectorPresented(room)) {
      macInspectorContent(room)
        .inspectorColumnWidth(min: MacWindowMinimum.panelWidth, ideal: 340, max: 420)
    }
    .frame(minHeight: MacWindowMinimum.height)
    .onChange(of: selection) { old, new in
      if case .group = old, old != new { groupPanelOpen = false }
    }
    .onChange(of: openBot(room)?.id, initial: true) { _, id in
      if let id {
        restoredBotId = id
        UserDefaults.standard.set(id, forKey: RoomBots.lastBotKey(room.profile))
      }
    }
    .onChange(of: room.bots.count, initial: true) { _, _ in
      guard selection == nil, !room.bots.isEmpty else { return }
      let saved = !restoredBotId.isEmpty ? restoredBotId : UserDefaults.standard.string(forKey: RoomBots.lastBotKey(room.profile))
      if let saved, room.bots.contains(where: { $0.id == saved }) {
        selection = .bot(saved)
      }
    }
    .background { botKeys(room) }
    .accessibilityHidden(searching)
    .environment(\.conversationCovered, searching)
    .overlay { searchPalette(room) }
    .animation(reduceMotion ? nil : .easeOut(duration: 0.14), value: searching)
    .sheet(isPresented: $showShortcuts) { KeyboardShortcutsSheet() }
    .focusedSceneValue(\.shortcutsCommand, ShortcutsCommand { showShortcuts = true })
    .focusedSceneValue(\.searchCommands, SearchCommands(botName: openBot(room)?.name, find: { openSearch(room, bot: openBot(room)?.id) },
                                                        search: { searching ? closeSearch(room) : openSearch(room) }))
    #endif
  }

  #if os(macOS)
  private func macWelcome(_ room: RoomStore) -> some View {
    GeometryReader { available in
      ScrollView {
        VStack(spacing: 14) {
          WelcomeFace()
          Text(Copy.hello(firstName)).font(Typography.display).accessibilityIdentifier("home.hello")
          TipView(QuickEntryTip())
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: 360)
          if room.hasLoaded && room.bots.isEmpty && room.groups.summaries.isEmpty {
            Text(seedingDefaultPA
              ? "Setting up your default Personal Assistant…"
              : "Connect a model and your Personal Assistant starts automatically, or pick any bot from the library.")
              .font(Typography.body)
              .foregroundStyle(Palette.muted)
              .multilineTextAlignment(.center)
              .frame(maxWidth: 360)
            Button {
              Haptics.play(.tap)
              showNewBot = true
            } label: {
              Text(seedingDefaultPA ? "Setting up PA…" : "Browse bot library")
                .font(Typography.name)
                .foregroundStyle(Palette.primaryForeground)
                .padding(.horizontal, 20)
                .frame(height: 42)
                .background(Palette.primary, in: Capsule())
            }
            .buttonStyle(TactilePressStyle(scale: 0.98))
            .disabled(seedingDefaultPA)
            .accessibilityIdentifier("home.firstBot")
            .padding(.top, 4)
            HStack(spacing: 12) {
              Button("Connect a model") {
                Haptics.play(.tap)
                settingsRoute.place = .models
              }
              .buttonStyle(.bordered)
              .accessibilityIdentifier("home.connectModel")
              Button("Use this Mac") {
                Haptics.play(.tap)
                settingsRoute.place = .computers
              }
              .buttonStyle(.bordered)
              .accessibilityIdentifier("home.useThisMac")
            }
            .task(id: "\(room.hasLoaded)-\(room.bots.count)-\(settingsRoute.place == nil)") {
              await seedDefaultPAIfNeeded(room)
            }
          } else {
            Text(Copy.pickABot).font(Typography.body).foregroundStyle(Palette.muted)
          }
        }
        .frame(maxWidth: .infinity, minHeight: available.size.height)
      }
    }
  }

  private func macInspectorPresented(_ room: RoomStore) -> Binding<Bool> {
    if case .bot(let id) = selection, room.bots.contains(where: { $0.id == id }) {
      return $panelOpen
    }
    if case .group(let id) = selection, room.groups.summaries.contains(where: { $0.id == id }) {
      return $groupPanelOpen
    }
    return .constant(false)
  }

  @ViewBuilder private func macInspectorContent(_ room: RoomStore) -> some View {
    if case .bot(let id) = selection, let bot = room.bots.first(where: { $0.id == id }) {
      BotProfileView(bot: bot, room: room, route: profileRoute, close: { panelOpen = false },
                     onOpenSettings: { settingsRoute.place = $0 },
                     topClearance: 12)
    } else if case .group(let id) = selection, let group = room.groups.summaries.first(where: { $0.id == id }) {
      GroupPanel(group: group, room: room, changes: room.groups.changes(for: group.id)) { groupPanelOpen = false }
    } else {
      Color.clear
    }
  }
  #endif

  #if os(iOS)
  private func openFromRoom(_ target: RoomSelection, room: RoomStore) {
    roomOpen = false
    guard path.last != target else { return }
    room.landOnWaiting(target)
    path = [target]
  }

  private var roomControl: some View {
    Button {
      Haptics.play(.tap)
      roomOpen = true
    } label: { Label(Copy.room, systemImage: "house") }
      .help(Copy.room)
      .accessibilityIdentifier("home.room")
  }
  #endif

  private func opener(_ room: RoomStore) -> SearchOpener {
    SearchOpener(room: room, selection: $selection, path: $path, openURL: openURL, panels: panels)
  }

  private func openSearch(_ room: RoomStore, bot: String? = nil) {
    #if os(macOS)
    guard NSApp.mainWindow?.attachedSheet == nil else { return }
    if !searching {
      let held = NSApp.mainWindow?.firstResponder
      let editor = held as? NSTextView
      returnFocus = editor?.isFieldEditor == true ? editor?.delegate as? NSView : held as? NSView
    }
    #endif
    room.search.open(bot: bot)
    searching = true
  }

  private func paletteActions(_ room: RoomStore) -> [PaletteAction] {
    var commands = PaletteCommands(room: room, openBot: openBotId, dark: scheme == .dark, newBot: { showNewBot = true },
                                   settings: showSettingsHome, place: { settingsRoute.place = $0 }, panel: togglePanel, theme: { appearance = scheme == .dark ? .light : .dark })
    #if os(macOS)
    commands.shortcuts = { showShortcuts = true }
    commands.macSettings = settingsSelection
    commands.canShowNotifications = { notifications != nil && store.sessionCookie() != nil }
    #endif
    return commands.actions
  }

  private var openBotId: String? {
    #if os(iOS)
    let shown = path.last
    #else
    let shown = selection
    #endif
    if case .bot(let id) = shown { return id }
    return nil
  }

  private func showSettingsHome() {
    #if os(iOS)
    showSettings = true
    #else
    openSettings()
    #endif
  }

  private func togglePanel() {
    #if os(iOS)
    if let openBotId { panels.pending = .init(botId: openBotId, tab: .details) }
    #else
    panelOpen.toggle()
    #endif
  }

  private func searchControl(_ room: RoomStore) -> some View {
    Button {
      Haptics.play(.tap)
      openSearch(room)
    } label: { Label(SearchWords.title, systemImage: "magnifyingglass") }
      .help(SearchWords.title)
      .accessibilityIdentifier("home.search")
  }

  private func showsConversation(_ room: RoomStore) -> Bool {
    if case .bot(let id) = selection { room.bots.contains { $0.id == id } } else { false }
  }

  #if os(macOS)
  private func botListMenu(_ room: RoomStore) -> some View {
    Menu { MarkAllReadButton(room: room) } label: { Label(Copy.botListMenu, systemImage: "ellipsis") }
      .help(Copy.botListMenu)
      .accessibilityIdentifier("home.botListMenu")
  }
  #endif

  private var newBotButton: some View {
    Button {
      Haptics.play(.tap)
      showNewBot = true
    } label: { Label(Copy.newBot, systemImage: "plus") }
      .accessibilityIdentifier("home.newBot")
  }

  @ViewBuilder private func roster(_ room: RoomStore) -> some View {
    #if os(macOS)
    rosterList(room, selection: Binding(get: { selection }, set: { next in
      if let next, next != selection { room.landOnWaiting(next) }
      selection = next
    }))
    #else
    rosterList(room, selection: nil)
    #endif
  }

  #if os(macOS)
  private func openBot(_ room: RoomStore) -> RosterBot? {
    guard case .bot(let id) = selection else { return nil }
    return room.bots.first { $0.id == id }
  }

  private func closeSearch(_ room: RoomStore, restoringFocus: Bool = true) {
    searching = false
    room.search.close()
    if restoringFocus, let returnFocus, let window = returnFocus.window { window.makeFirstResponder(returnFocus) }
    returnFocus = nil
  }

  @ViewBuilder private func searchPalette(_ room: RoomStore) -> some View {
    if searching {
      ZStack(alignment: .top) {
        Palette.background.opacity(0.55).ignoresSafeArea()
          .contentShape(Rectangle())
          .onTapGesture { closeSearch(room) }
          .accessibilityHidden(true)
        GeometryReader { space in
          SearchPalette(room: room, opener: opener(room), actions: paletteActions(room)) { closeSearch(room, restoringFocus: $0 == .cancelled) }
            .frame(maxWidth: .infinity)
            .padding(.top, max(24, space.size.height * 0.14))
            .transition(reduceMotion ? .opacity : .scale(scale: 0.98).combined(with: .opacity))
        }
      }
      .transition(.opacity)
    }
  }

  @ViewBuilder private func botKeys(_ room: RoomStore) -> some View {
    ZStack {
      ForEach(Array(room.rosterBots.prefix(9).enumerated()), id: \.element.id) { index, bot in
        Button("") { opener(room).go(.bot(bot.id)) }
          .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
      }
      Button("") { step(-1, in: room) }.keyboardShortcut(.upArrow, modifiers: .option)
      Button("") { step(1, in: room) }.keyboardShortcut(.downArrow, modifiers: .option)
      Button("") { openSearch(room) }.keyboardShortcut("f", modifiers: [.command, .shift])
    }
    .opacity(0)
    .accessibilityHidden(true)
  }

  private func step(_ offset: Int, in room: RoomStore) {
    let bots = room.rosterBots
    guard !bots.isEmpty else { return }
    let current = bots.firstIndex { RoomSelection.bot($0.id) == selection }
    let next = current.map { min(max($0 + offset, 0), bots.count - 1) } ?? (offset > 0 ? 0 : bots.count - 1)
    opener(room).go(.bot(bots[next].id))
  }
  #endif

  #if os(macOS)
  static let minimumPortraitWidth: CGFloat = 106
  private static let pinGap: CGFloat = 4
  private static let portraitMenuSize: CGFloat = 22
  #else
  static let minimumPortraitWidth: CGFloat = 162
  private static let pinGap: CGFloat = 6
  private static let portraitMenuSize: CGFloat = 44
  #endif

  static func pinPairWidth(for portraitWidth: CGFloat) -> CGFloat {
    max(minimumPortraitWidth, portraitWidth) * 2 + pinGap
  }

  @ViewBuilder private func rosterList(_ room: RoomStore, selection: Binding<RoomSelection?>?) -> some View {
    List(selection: selection) {
      let rows = RosterHold.arrange(room.rosterBots, holding: hold)
      let pins = rows.prefix { $0.pinned }.count
      let fits = !rosterTextSize.isAccessibilitySize && pinAreaWidth >= Self.pinPairWidth(for: portraitWidth)
      let paired = fits ? pins - pins % 2 : 0
      if pins > 0 { sectionLabel(pinned: true) }
      ForEach(Array(rows.enumerated()), id: \.element.bot.id) { index, row in
        if pins > 0 && index == pins { sectionLabel(pinned: false) }
        if index >= paired {
          rosterEntry(row.bot, pinned: row.pinned, room: room)
        } else if index.isMultiple(of: 2) {
          HStack(alignment: .top, spacing: Self.pinGap) {
            pinPortrait(row.bot, room: room)
            pinPortrait(rows[index + 1].bot, room: room)
          }
          .selectionDisabled()
          .listRowSeparator(.hidden)
          .listRowInsets(pinInsets)
          #if os(iOS)
          .listRowBackground(Palette.background)
          #endif
        }
      }
      ForEach(room.groups.summaries) { group in
        groupListEntry(group, room: room)
      }
      if let problem = room.groups.problem {
        VStack(alignment: .leading, spacing: 4) {
          Text(problem).font(Typography.caption).foregroundStyle(Palette.muted)
          Button(Copy.tryAgain) { Task { await room.groups.read() } }.buttonStyle(.plain)
        }
      }
    }
    .task { await room.groups.read() }
    .markAllReadFailure(room)
    .animation(room.orderMovesLive && !reduceMotion ? .easeOut(duration: 0.18) : nil, value: RosterHold.arrange(room.rosterBots, holding: hold).map(\.bot.id))
    #if os(macOS)
    .onReceive(NotificationCenter.default.publisher(for: NSMenu.didBeginTrackingNotification)) { _ in
      if hold == nil { hold = RosterHold(room.rosterBots) }
    }
    .onReceive(NotificationCenter.default.publisher(for: NSMenu.didEndTrackingNotification)) { _ in hold = nil }
    #endif
    .alert(pinFailure?.message ?? "", isPresented: Binding(get: { pinFailure != nil }, set: { if !$0 { pinFailure = nil } }),
           presenting: pinFailure) { failure in
      Button(Copy.tryAgain) { pin(failure.botId, pinned: failure.pinned, room: room) }
      Button(Copy.cancel, role: .cancel) {}
    }
    .alert(muteFailure.map { Copy.muteFailed($0.botName) } ?? "", isPresented: Binding(get: { muteFailure != nil }, set: { if !$0 { muteFailure = nil } }),
           presenting: muteFailure) { failure in
      Button(Copy.tryAgain) { mute(failure.botId, name: failure.botName, muted: failure.muted, room: room) }
      Button(Copy.cancel, role: .cancel) {}
    } message: { failure in
      Text(failure.reason)
    }
    .overlay {
      if room.rosterBots.isEmpty && room.groups.summaries.isEmpty &&
          (!room.hasLoaded || (!room.groups.loaded && room.groups.problem == nil)) {
        RosterPendingView(connected: store.connection == .live && (room.connection == .live || room.connection == .updating))
      } else if room.hasLoaded && room.rosterBots.isEmpty && room.groups.loaded && room.groups.summaries.isEmpty {
        VStack(spacing: 14) {
          WelcomeFace()
          Text(Copy.rosterEmpty)
            .font(Typography.body)
            .foregroundStyle(Palette.muted)
            .multilineTextAlignment(.center)
          Button { showNewBot = true } label: { NewBotPillLabel() }
            .buttonStyle(.plain)
            .accessibilityIdentifier("roster.newBot")
          Button("Connect a model") {
            Haptics.play(.tap)
            settingsRoute.place = .models
          }
          .buttonStyle(.plain)
          .font(Typography.meta)
          .foregroundStyle(Palette.primary)
          .accessibilityIdentifier("roster.connectModel")
        }
        .padding(.horizontal, 40)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("roster.empty")
      }
    }
    #if os(macOS)
    .listStyle(.sidebar)
    #else
    .listStyle(.plain)
    .scrollContentBackground(.hidden)
    .background(Palette.background)
    #endif
    .refreshable {
      Haptics.play(.soft)
      await room.read()
      await room.groups.read()
    }
    .accessibilityIdentifier("roster")
    #if os(iOS)
    .navigationTitle("Botroom")
    #endif
  }

  @ViewBuilder private func groupListEntry(_ group: GroupSummary, room: RoomStore) -> some View {
    groupRow(group, room: room)
      .tag(RoomSelection.group(group.id))
      .contextMenu {
        Button {
          #if os(iOS)
          path = [.group(group.id)]
          #else
          selection = .group(group.id)
          #endif
        } label: {
          Label("Open group", systemImage: "bubble.left.and.bubble.right")
        }
        Divider()
        MarkAllReadButton(room: room)
      }
      #if os(iOS)
      .listRowBackground(Palette.background)
      .listRowSeparator(.hidden)
      .listRowInsets(EdgeInsets(top: 5, leading: 24 - RosterRow.dotSlot, bottom: 5, trailing: 20))
      #else
      .listRowSeparator(.hidden)
      .listRowInsets(EdgeInsets(top: 4, leading: 12 - RosterRow.dotSlot, bottom: 4, trailing: 10))
      #endif
  }

  private func rosterEntry(_ bot: RosterBot, pinned: Bool, room: RoomStore) -> some View {
    rosterRow(bot, style: pinned ? .pinned : .recent, room: room)
      .tag(RoomSelection.bot(bot.id))
      .contextMenu { botActions(bot, room: room) }
      #if os(iOS)
      .swipeActions(edge: .leading, allowsFullSwipe: true) { pinMenu(bot, room: room).tint(Palette.info) }
      .swipeActions(edge: .trailing, allowsFullSwipe: false) { muteButton(bot, room: room).tint(Palette.muted) }
      .listRowBackground(Palette.background)
      .listRowSeparator(.hidden)
      .listRowInsets(EdgeInsets(top: 5, leading: 24 - RosterRow.dotSlot, bottom: 5, trailing: 20))
      #else
      .listRowSeparator(.hidden)
      .listRowInsets(EdgeInsets(top: 4, leading: 12 - RosterRow.dotSlot, bottom: 4, trailing: 10))
      #endif
  }

  @ViewBuilder private func botActions(_ bot: RosterBot, room: RoomStore) -> some View {
    if let calls = CallCoordinator.installed {
      let liveHere = calls.activeBotId == bot.id && calls.isCallActive
      Button(role: liveHere ? .destructive : nil) {
        if liveHere {
          Haptics.play(.stop)
          calls.endCall()
        } else {
          Haptics.play(.impact)
          Task { _ = await calls.startOutgoingCall(botId: bot.id, botName: bot.name, chatId: room.chatIds[bot.id]) }
        }
      } label: {
        Label(liveHere ? "End call" : "Call \(bot.name)", systemImage: liveHere ? "phone.down.fill" : "phone")
      }
      .disabled(calls.isCallActive && !liveHere)
      Divider()
    }
    pinMenu(bot, room: room)
    muteButton(bot, room: room)
    #if os(macOS)
    Divider()
    MarkAllReadButton(room: room)
    #endif
  }

  private func pinPortrait(_ bot: RosterBot, room: RoomStore) -> some View {
    ZStack(alignment: .topTrailing) {
      rosterRow(bot, style: .portrait, room: room)
        .contextMenu { botActions(bot, room: room) }
        .accessibilityActions {
          pinMenu(bot, room: room)
          muteButton(bot, room: room)
        }
      Menu {
        botActions(bot, room: room)
      } label: {
        Image(systemName: "ellipsis")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .frame(width: Self.portraitMenuSize, height: Self.portraitMenuSize)
          .contentShape(Rectangle())
      }
      .menuStyle(.button)
      .buttonStyle(.borderless)
      .menuIndicator(.hidden)
      .fixedSize()
      .accessibilityLabel("More for \(bot.name)")
    }
    .frame(maxWidth: .infinity, alignment: .top)
    .id(bot.id)
  }

  @ViewBuilder private func rosterRow(_ bot: RosterBot, style: RosterRow.Style, room: RoomStore) -> some View {
    let row = RosterRow(bot: bot, faceSize: Self.faceSize, timeZone: room.timeZone, style: style)
    #if os(iOS)
    Button {
      Haptics.play(.tap)
      room.landOnWaiting(.bot(bot.id))
      path.append(.bot(bot.id))
    } label: {
      row
    }
    .buttonStyle(TactilePressStyle(scale: 0.985, pressedOpacity: 0.9))
    #else
    if style == .portrait {
      let selected = selection == .bot(bot.id)
      Button {
        if !selected {
          room.landOnWaiting(.bot(bot.id))
          selection = .bot(bot.id)
        }
      } label: {
        row
      }
      .buttonStyle(.plain)
      .background(selected ? Palette.foreground.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 8))
      .help(RosterRow.line(for: bot) ?? bot.name)
      .accessibilityAddTraits(selected ? .isSelected : [])
    } else {
      row
    }
    #endif
  }

  private var pinInsets: EdgeInsets {
    #if os(iOS)
    EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12)
    #else
    EdgeInsets()
    #endif
  }

  private func sectionLabel(pinned: Bool) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      if !pinned { Divider() }
      HStack(spacing: 6) {
        if pinned {
          Image(systemName: "pin")
            .rotationEffect(.degrees(34))
            .foregroundStyle(Palette.muted)
            .accessibilityHidden(true)
        }
        Text(pinned ? Copy.pinnedSection : Copy.recentSection)
          .accessibilityAddTraits(.isHeader)
      }
      .font(Typography.caption)
      .padding(.leading, 10)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
      if pinned { pinAreaWidth = width }
    }
    .padding(.top, 10)
    .listRowSeparator(.hidden)
    .listRowInsets(pinInsets)
    #if os(iOS)
    .listRowBackground(Palette.background)
    #endif
  }

  @ViewBuilder private func pinMenu(_ bot: RosterBot, room: RoomStore) -> some View {
    if let roster = bot.roster {
      let offline = store.connection == .offline || room.connection == .offline
      Button { pin(bot.id, pinned: !roster.pinned, room: room) } label: {
        Label(roster.pinned ? Copy.unpin : Copy.pinToTop, systemImage: roster.pinned ? "pin.slash" : "pin")
      }
      .disabled(offline)
      if offline { Text(Copy.reconnectToSavePins) }
    }
  }

  @ViewBuilder private func muteButton(_ bot: RosterBot, room: RoomStore) -> some View {
    if let muted = bot.notificationsMuted {
      Button { mute(bot.id, name: bot.name, muted: !muted, room: room) } label: {
        Label(muted ? Copy.unmuteNotifications : Copy.muteNotifications, systemImage: muted ? "bell" : "bell.slash")
      }
      .disabled(store.connection == .offline || room.connection == .offline)
    }
  }

  private func mute(_ botId: String, name: String, muted: Bool, room: RoomStore) {
    Task {
      if case .refused(let reason) = await room.setNotificationsMuted(muted, botId: botId) {
        Haptics.play(.error)
        muteFailure = MuteFailure(botId: botId, botName: name, muted: muted, reason: reason)
      } else {
        Haptics.play(.selection)
      }
    }
  }

  private func pin(_ botId: String, pinned: Bool, room: RoomStore) {
    Task {
      switch await room.setPin(botId: botId, pinned: pinned) {
      case .saved:
        Haptics.play(.selection)
      case .offline:
        Haptics.play(.error)
        pinFailure = PinFailure(botId: botId, pinned: pinned, message: Copy.reconnectToSavePins)
      case .failed(let message):
        Haptics.play(.error)
        pinFailure = PinFailure(botId: botId, pinned: pinned, message: message)
      }
    }
  }

  @ViewBuilder private func groupRow(_ group: GroupSummary, room: RoomStore) -> some View {
    #if os(iOS)
    Button {
      Haptics.play(.tap)
      room.landOnWaiting(.group(group.id))
      path.append(.group(group.id))
    } label: {
      GroupRosterRow(group: group, bots: room.groups.bots, faceSize: Self.faceSize)
    }
    .buttonStyle(TactilePressStyle(scale: 0.985, pressedOpacity: 0.9))
    #else
    GroupRosterRow(group: group, bots: room.groups.bots, faceSize: Self.faceSize)
    #endif
  }

  #if os(iOS)
  static let faceSize: CGFloat = 44
  #else
  static let faceSize: CGFloat = 32
  #endif

  private var firstName: String {
    profile.account.name.split(separator: " ").first.map(String.init) ?? profile.account.name
  }

  private var initials: String {
    profile.account.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
  }

  #if os(iOS)
  private var accountControl: some View {
    Button {
      Haptics.play(.tap)
      showSettings = true
    } label: {
      Text(initials).font(.caption2.weight(.semibold))
        .foregroundStyle(Palette.foreground)
        .frame(width: 32, height: 32)
        .background(Palette.accent, in: Circle())
        .overlay(Circle().strokeBorder(Palette.border.opacity(0.8), lineWidth: 0.75))
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(TactileIconStyle(scale: 0.92, hoverSize: 34, hoverOpacity: 0))
    .accessibilityLabel(Text("\(Copy.settings), \(profile.account.name)"))
    .accessibilityIdentifier("home.accountRow")
  }
  #else
  private var macAccountRow: some View {
    VStack(spacing: 4) {
      Button {
        settingsRoute.place = .appConnections
      } label: {
        HStack(spacing: 10) {
          Image(systemName: "square.grid.2x2")
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Palette.muted)
            .frame(width: 28, height: 28)
          Text("Connect apps").font(ConversationAppearance.preview.weight(.medium)).lineLimit(1)
          Spacer()
        }
        .padding(.horizontal, 10)
        .frame(height: 36)
        .tactileHover(in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .contentShape(Rectangle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, pressedOpacity: 0.88))
      .accessibilityIdentifier("home.connectApps")
      SettingsLink {
        HStack(spacing: 10) {
          Text(initials)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(Palette.foreground)
            .frame(width: 28, height: 28)
            .background(Palette.accent, in: Circle())
            .overlay(Circle().strokeBorder(Palette.border.opacity(0.75), lineWidth: 0.75))
          Text(profile.account.name).font(ConversationAppearance.preview.weight(.medium)).lineLimit(1)
          Spacer()
          Image(systemName: "gearshape").foregroundStyle(Palette.muted)
        }
        .padding(.horizontal, 10)
        .frame(height: 40)
        .tactileHover(in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .contentShape(Rectangle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.985, pressedOpacity: 0.88))
      .accessibilityIdentifier("home.accountRow")
    }
    .padding(.horizontal, 6)
    .padding(.bottom, 6)
  }
  #endif

  private func seedDefaultPAIfNeeded(_ room: RoomStore) async {
    guard !attemptedDefaultPA, !seedingDefaultPA, room.hasLoaded, room.bots.isEmpty, room.groups.summaries.isEmpty else { return }
    let newBot = room.botProfiles.newBot
    _ = await newBot.open()
    guard newBot.value?.starterBotSeeded == false, newBot.canCreate else { return }
    attemptedDefaultPA = true
    seedingDefaultPA = true
    defer { seedingDefaultPA = false }
    if case .created(let id) = await newBot.createDefaultPA(), await room.arrive(id) {
      #if os(iOS)
      path = [.bot(id)]
      #else
      selection = .bot(id)
      #endif
    }
  }
}

struct MuteFailure: Equatable {
  let botId: String
  let botName: String
  let muted: Bool
  let reason: String
}

struct PinFailure: Equatable {
  let botId: String
  let pinned: Bool
  let message: String
}

struct ConnectionLine: View {
  var store: AccountStore? = nil
  var room: RoomStore? = nil
  @Environment(AccountStore.self) private var envAccount: AccountStore?
  @Environment(\.openURL) private var openURL
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize
  @ReducedMotion private var reduceMotion

  private var account: AccountStore? { store ?? envAccount }

  private var connection: AccountStore.Connection {
    if let account, account.connection != .live { return account.connection }
    guard let room else { return .live }
    if room.connection != .live { return room.connection }
    return room.isStreaming && !room.hasFreshSnapshot ? .updating : .live
  }

  var body: some View {
    if connection != .live {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 10) {
          Text(words)
            .font(Typography.meta)
            .foregroundStyle(Palette.muted)
            .fixedSize()
          Spacer(minLength: 8)
          HStack(spacing: 16) { actions }.fixedSize()
        }
        VStack(alignment: .leading, spacing: 0) {
          Text(words)
            .font(Typography.meta)
            .foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
          actionLayout { actions }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 10)
      .background(Palette.accent)
      .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
    }
  }

  private var actionLayout: AnyLayout {
    dynamicTypeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
      : AnyLayout(HStackLayout(spacing: 16))
  }

  private var actionHeight: CGFloat {
    #if os(iOS)
    44
    #else
    24
    #endif
  }

  @ViewBuilder private var actions: some View {
    if connection == .unreachable {
      Button { openURL(Self.tailscaleStore) } label: {
        Text(Copy.openTailscale)
          .font(Typography.meta)
          .frame(minWidth: 44, minHeight: actionHeight, alignment: .leading)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .foregroundStyle(Palette.primary)
      .accessibilityIdentifier("connection.openTailscale")
    }
    if connection != .reconnecting && connection != .updating {
      Button { Task { await account?.refresh(); await room?.read() } } label: {
        Text(Copy.tryAgain)
          .font(Typography.meta)
          .frame(minWidth: 44, minHeight: actionHeight, alignment: .leading)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .foregroundStyle(Palette.primary)
      .accessibilityIdentifier("connection.retry")
    }
  }

  private var words: String {
    switch connection {
    case .offline: Copy.offline
    case .reconnecting: Copy.reconnecting
    case .updating: Copy.updating
    case .live, .unreachable: Copy.unreachable
    }
  }

  #if os(iOS)
  static let tailscaleStore = URL(string: "https://apps.apple.com/app/id1470499037")!
  #else
  static let tailscaleStore = URL(string: "https://apps.apple.com/app/id1475387142")!
  #endif
}

struct UpdateRequiredView: View {
  @Environment(\.openURL) private var openURL
  var body: some View {
    VStack(spacing: 14) {
      WelcomeFace()
      Text(Copy.updateHeading).font(Typography.display)
      Text(Copy.updateLine).font(Typography.body).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
      Button(Copy.openTestFlight) { openURL(URL(string: "itms-beta://")!) }
        .buttonStyle(.borderedProminent)
        .tint(Palette.primary)
        .padding(.top, 8)
    }
    .padding(32)
    .frame(maxWidth: 420)
  }
}
