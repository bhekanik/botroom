import BotroomCore
import BotroomDesign
import BotroomFeatures
import CoreSpotlight
import SwiftUI
import WidgetKit

@main
struct BotroomApp: App {
  @State private var account: AccountStore
  @State private var rooms: RoomHub
  @State private var notifications: NotificationCoordinator
  @State private var calls: CallCoordinator
  @State private var appLock: AppLockCoordinator
  @State private var meetingRecorder: MeetingRecorder
  @State private var drainingDrops = false
  #if os(macOS)
  @State private var settingsSelection = MacSettingsSelection()
  #endif
  #if os(iOS)
  @AppStorage(HapticsPreference.storageKey) private var hapticsEnabled = true
  @AppStorage("appearance.reduceMotion") private var reduceMotion = false
  @State private var recordings = WatchRecordingInbox()
  @State private var liveActivity = CallLiveActivityController()
  @State private var recordingActivity = RecordingLiveActivityController()
  @State private var workActivity = BotWorkLiveActivityController()
  #endif
  @Environment(\.scenePhase) private var scenePhase
  #if os(macOS)
  @NSApplicationDelegateAdaptor(BotroomAppDelegate.self) private var appDelegate
  #else
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  #endif

  init() {
    Typography.registerFonts()
    BotroomTips.configure()
    #if os(iOS)
    UISwitch.appearance().onTintColor = UIColor { traits in
      if traits.userInterfaceStyle == .dark {
        return UIColor(red: 48 / 255, green: 209 / 255, blue: 88 / 255, alpha: 1)
      }
      return UIColor(red: 36 / 255, green: 138 / 255, blue: 61 / 255, alpha: 1)
    }
    #endif
    let info = Bundle.main.infoDictionary ?? [:]
    #if DEBUG
    if ProcessInfo.processInfo.arguments.contains("--reset-state"), !NativeHomeFixtureConfiguration.requested {
      KeychainSessionVault().deleteAll()
      try? FileProfileStore().save(StoredProfiles())
    }
    #endif
    let account = Self.makeAccount(info: info)
    let rooms = RoomHub(account: account)
    #if DEBUG
    if !RootView.usesConversationFixture { rooms.begin() }
    #else
    rooms.begin()
    #endif
    _account = State(initialValue: account)
    _rooms = State(initialValue: rooms)
    #if os(iOS)
    AppDelegate.onBackgroundRefresh = { chatId in await rooms.ensureRoomForCall()?.catchUp(chatId: chatId) }
    let platform = "ios"
    #else
    let platform = "macos"
    #endif
    let notifications = NotificationCoordinator(account: account, target: PushTarget(
      platform: platform,
      environment: info["BotroomAPNsEnvironment"] as? String ?? "production",
      bundleId: Bundle.main.bundleIdentifier ?? "xyz.planetaryescape.Botroom",
      appBuild: info["CFBundleVersion"] as? String ?? "0"))
    notifications.install()
    let appLock = AppLockCoordinator()
    appLock.install()
    let calls = CallCoordinator(account: account, notifications: notifications)
    calls.bindVoice(to: rooms)
    calls.install()
    let meetingRecorder = MeetingRecorder()
    meetingRecorder.install()
    _notifications = State(initialValue: notifications)
    _calls = State(initialValue: calls)
    _appLock = State(initialValue: appLock)
    _meetingRecorder = State(initialValue: meetingRecorder)
  }

  @MainActor
  private func pickTargetBot(id: String? = nil) -> (room: RoomStore, bot: RosterBot)? {
    guard let profile = account.currentProfile, let room = rooms.room(for: profile) else { return nil }
    let candidates = room.rosterBots.isEmpty ? room.bots : room.rosterBots
    if let id {
      guard let bot = candidates.first(where: { $0.id == id }) else { return nil }
      return (room, bot)
    }
    if let pinned = candidates.first(where: { $0.roster?.pinned == true }) {
      return (room, pinned)
    }
    guard let first = candidates.first else { return nil }
    return (room, first)
  }

  @MainActor
  private func buildSharedSnapshot() -> BotroomSharedSnapshot {
    guard let profile = account.currentProfile else { return BotroomSharedSnapshot() }
    let room = rooms.room(for: profile)
    if room?.hasFreshSnapshot != true, room?.attentionCount == nil, room?.attention.snapshot == nil {
      let cached = BotroomSharedSnapshot.load()
      if cached.signedIn, cached.partition == profile.partition { return cached }
    }
    guard let room else { return BotroomSharedSnapshot() }
    let source = room.rosterBots.isEmpty ? room.bots : room.rosterBots
    let unreadChats = room.attention.snapshot?.unreadChats ?? []
    let bots = source.map { bot -> SharedBotSummary in
      let chatId = room.chatIds[bot.id]
      let unread = chatId.map { unreadChats.contains($0) ? 1 : 0 } ?? 0
      return SharedBotSummary(
        id: bot.id,
        name: bot.name,
        chatId: chatId,
        pinned: bot.roster?.pinned == true,
        state: bot.activity?.state ?? "idle",
        statusLabel: bot.activity?.label,
        preview: bot.preview,
        needsYou: bot.needsYou,
        unreadCount: unread
      )
    }
    let waitingItems = (room.attention.snapshot?.items ?? [])
      .filter { $0.section == .waiting || $0.section == .failures }
      .compactMap { item -> SharedWaitingItem? in
        guard let botId = item.botId, let chatId = item.chatId ?? room.chatIds[botId] else { return nil }
        let matchedBot = room.bots.first(where: { $0.id == botId })
        let name = matchedBot?.name ?? item.title
        let kind: String
        if item.section == .failures {
          kind = "failure"
        } else if matchedBot?.roster?.signal == .approval {
          kind = "escalation"
        } else {
          kind = "input"
        }
        return SharedWaitingItem(
          id: item.id,
          botId: botId,
          botName: name,
          chatId: chatId,
          cardId: item.anchor.isEmpty ? nil : item.anchor,
          body: item.detail.isEmpty ? item.title : item.detail,
          kind: kind,
          at: item.at.map { Date(timeIntervalSince1970: $0 / 1000) }
        )
      }
    return BotroomSharedSnapshot(
      signedIn: true,
      partition: profile.partition,
      updatedAt: Date(),
      attentionCount: room.attentionCount ?? 0,
      bots: bots,
      waiting: waitingItems
    )
  }

  @MainActor
  private func syncSharedIntegrations() {
    let snapshot = buildSharedSnapshot()
    BotroomSharedSnapshot.save(snapshot)
    WidgetCenter.shared.reloadAllTimelines()
    SpotlightIndexer.shared.index(snapshot: snapshot)
    #if os(iOS)
    AppDelegate.updateQuickActions(waiting: snapshot.waiting, bots: snapshot.bots)
    syncWatchContext(snapshot: snapshot)
    #endif
  }

  #if os(iOS)
  @MainActor
  private func syncWorkActivity() {
    guard let profile = account.currentProfile else {
      if account.storedSignIn() == nil { workActivity.endAll() }
      return
    }
    guard let room = rooms.room(for: profile) else { return }
    workActivity.sync(bots: room.bots, chatIds: room.chatIds)
  }

  @MainActor
  private func registerWorkActivity(_ activityID: String, token: String, work: FollowedWork) async {
    let background = UIApplication.shared.beginBackgroundTask(withName: "Botroom Live Activity")
    defer { if background != .invalid { UIApplication.shared.endBackgroundTask(background) } }
    let environment = Bundle.main.infoDictionary?["BotroomAPNsEnvironment"] as? String ?? "production"
    for wait in [1, 4, 0] {
      guard !Task.isCancelled, let signIn = account.storedSignIn() else { return }
      switch await NotificationsClient().registerLiveActivity(
        id: activityID, token: token, environment: environment, work: work,
        at: signIn.profile.address, cookie: signIn.cookie
      ) {
      case .failure(.offline), .failure(.unreachable):
        try? await Task.sleep(for: .seconds(wait))
      case .success, .failure:
        return
      }
    }
  }
  #endif

  @MainActor
  private func syncWatchContext(snapshot: BotroomSharedSnapshot? = nil) {
    #if os(iOS)
    publishWatchContext(snapshot: snapshot)
    Task { await WatchSessionBridge.shared.drainInbox() }
    #endif
  }

  @MainActor
  private func publishWatchContext(snapshot: BotroomSharedSnapshot? = nil) {
    #if os(iOS)
    let current = snapshot ?? buildSharedSnapshot()
    let target = pickTargetBot()
    WatchSessionBridge.shared.publishContext(
      signedIn: current.signedIn,
      botId: target?.bot.id,
      botName: target?.bot.name,
      needsYouCount: current.attentionCount,
      hapticsEnabled: hapticsEnabled,
      reduceMotion: reduceMotion,
      activeCallBot: calls.activeBotName,
      bots: current.bots,
      waiting: current.waiting
    )
    #endif
  }

  @MainActor
  private func drainSharedDrops() async {
    guard !drainingDrops, scenePhase == .active, !appLock.covered else { return }
    let items = SharedDropStore.loadAll()
    guard !items.isEmpty else { return }
    guard let profile = account.currentProfile, let room = rooms.room(for: profile), !room.bots.isEmpty else { return }
    drainingDrops = true
    defer { drainingDrops = false }
    for item in items {
      guard account.currentProfile == profile, scenePhase == .active, !appLock.covered else { return }
      guard let botId = item.destination(in: profile.partition, bots: Set(room.bots.map(\.id))) else { continue }
      let attachments: [(id: String, source: AttachmentSource)] = item.attachments.compactMap { attachment in
        guard let uploadId = attachment.uploadId else { return nil }
        let url = SharedDropStore.attachmentURL(for: attachment)
        guard FileManager.default.isReadableFile(atPath: url.path) else { return nil }
        let source: AttachmentSource = {
          guard let data = try? SharedDropStore.readFile(at: url) else { return .failure(.unreadable(name: attachment.fileName)) }
          return .success(PickedFile(name: attachment.fileName, data: data, origin: attachment.mimeType.hasPrefix("image/") ? .photo : .file))
        }
        return (uploadId, source)
      }
      guard attachments.count == item.attachments.count else { continue }
      let chatId = await room.sendQuickMessage(
        botId: botId,
        text: item.composedMessage,
        attachments: attachments,
        operationId: item.id
      )
      if let chatId {
        SharedDropStore.remove(item)
        guard account.currentProfile == profile else { return }
        notifications.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
      } else {
        break
      }
    }
  }

  @MainActor
  private func wireAppIntegrations() {
    #if os(macOS)
    QuickEntryController.shared.install(
      roomProvider: { account.currentProfile.flatMap { rooms.room(for: $0) } },
      openBot: { botId, chatId in
        notifications.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
        NSApp.activate()
      }
    )
    #endif
    #if os(iOS)
    calls.onLiveActivityChange = { botName, triggerLabel, phase, startedAt in
      liveActivity.update(botName: botName, triggerLabel: triggerLabel, phase: phase, startedAt: startedAt)
      syncWatchContext()
    }
    workActivity.onToken = { activityID, token, work in
      await registerWorkActivity(activityID, token: token, work: work)
    }
    workActivity.onEnd = { activityID in
      guard let signIn = account.storedSignIn() else { return }
      _ = await NotificationsClient().endLiveActivity(id: activityID, at: signIn.profile.address, cookie: signIn.cookie)
    }
    syncWorkActivity()
    meetingRecorder.onLiveActivityChange = { botName, startedAt in
      recordingActivity.update(botName: botName, startedAt: startedAt)
    }
    WatchSessionBridge.shared.onSubmitWatchAudio = { botId, title, durationSec, data in
      guard let target = pickTargetBot(id: botId) else { return false }
      let chosenBotId = target.bot.id
      if case .success = await target.room.submitMeetingAudio(
        botId: chosenBotId,
        title: title,
        durationSec: durationSec,
        audio: data
      ) {
        return true
      }
      return false
    }
    let submitWatchText: @MainActor (_ botId: String?, _ text: String) async -> String? = { botId, text in
      guard let target = pickTargetBot(id: botId) else { return nil }
      let chosenBotId = target.bot.id
      let baselinePreview = target.room.bots.first(where: { $0.id == chosenBotId })?.preview
      let chatId = await target.room.sendQuickMessage(botId: chosenBotId, text: text)
      guard chatId != nil else { return nil }
      let room = target.room
      Task { @MainActor in
        for _ in 0..<30 {
          try? await Task.sleep(for: .milliseconds(1500))
          await room.read()
          guard let bot = room.bots.first(where: { $0.id == chosenBotId }) else { break }
          let current = bot.preview?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
          let stillWorking = bot.runId != nil || bot.activity?.state == "working"
          if !current.isEmpty && current != baselinePreview && !stillWorking {
            WatchSessionBridge.shared.pushBotReply(
              botId: chosenBotId,
              text: current,
              replyId: "\(chosenBotId)-\(Int(Date().timeIntervalSince1970))"
            )
            syncWatchContext()
            break
          }
        }
      }
      return chosenBotId
    }
    WatchSessionBridge.shared.onUnclaimed = { items in
      recordings.notes = items.map { item in
        WatchRecordingInbox.Note(id: item.id, startedAt: item.startedAt, audio: item.audioURL) {
          try FileManager.default.removeItem(at: item.audioURL)
          try FileManager.default.removeItem(at: item.metadataURL)
        }
      }
    }
    WatchSessionBridge.shared.isBotGone = { botId in
      guard let profile = account.currentProfile, let room = rooms.room(for: profile), room.hasFreshSnapshot else { return false }
      return !room.bots.contains { $0.id == botId } && !room.rosterBots.contains { $0.id == botId }
    }
    WatchSessionBridge.shared.onSubmitWatchMessage = { botId, text in
      await submitWatchText(botId, text) != nil
    }
    WatchSessionBridge.shared.onSubmitWatchVoiceTurn = { botId, durationSec, data in
      guard let target = pickTargetBot(id: botId) else { return .retry }
      let chosenBotId = target.bot.id
      switch await target.room.transcribeWatchVoiceTurn(
        botId: chosenBotId,
        audio: data,
        durationSec: durationSec
      ) {
      case .success(let words):
        guard let sentBotId = await submitWatchText(chosenBotId, words) else {
          return .retry
        }
        return .sent(botId: sentBotId, transcript: words)
      case .failure(.empty):
        return .drop(reason: "Didn't catch that. Tap Talk to try again.")
      case .failure(.signedOut):
        return .drop(reason: "Sign in to Botroom on iPhone.")
      case .failure(.failed(let message, let keep)):
        return keep ? .retry : .drop(reason: message)
      }
    }
    WatchSessionBridge.shared.onStartWatchCall = { botId in
      guard let target = pickTargetBot(id: botId) else { return false }
      let chosenBot = target.bot
      return await calls.startOutgoingCall(
        botId: chosenBot.id,
        botName: chosenBot.name,
        chatId: target.room.chatIds[chosenBot.id]
      )
    }
    AppDelegate.onBackgroundRefresh = { chatId in
      guard let room = rooms.ensureRoomForCall() else { return }
      await room.catchUp(chatId: chatId)
      syncWorkActivity()
      syncSharedIntegrations()
    }
    AppDelegate.onMemoryWarning = {
      if let profile = account.currentProfile, let room = rooms.room(for: profile) {
        room.evictInactiveState()
      }
    }
    #endif
    BotroomIntentBridge.onOpenVoice = {
      guard let target = pickTargetBot() else {
        BotroomIntentBridge.pendingVoice = true
        return
      }
      calls.openVoiceMode(botId: target.bot.id, chatId: target.room.chatIds[target.bot.id])
    }
    BotroomIntentBridge.onCallBot = { id in
      guard let target = pickTargetBot(id: id) else {
        BotroomIntentBridge.pendingCallBotId = .some(id)
        return
      }
      Task {
        _ = await calls.startOutgoingCall(
          botId: target.bot.id,
          botName: target.bot.name,
          chatId: target.room.chatIds[target.bot.id]
        )
      }
    }
    BotroomIntentBridge.onRecordMeeting = {
      guard let target = pickTargetBot() else {
        BotroomIntentBridge.pendingRecordMeeting = true
        return
      }
      Task {
        _ = await meetingRecorder.start(botName: target.bot.name)
        notifications.pendingLink = .bot(botId: target.bot.id)
      }
    }
    BotroomIntentBridge.onSendMessage = { item in
      guard !appLock.covered, let profile = account.currentProfile, item.partition == profile.partition,
            let botId = item.botId, let target = pickTargetBot(id: botId) else { return nil }
      let chatId = await target.room.sendQuickMessage(botId: botId, text: item.text, operationId: item.id)
      return chatId != nil ? target.bot.name : nil
    }
    BotroomIntentBridge.onToggleCallMute = {
      calls.setMuted(!calls.isMuted)
    }
    BotroomIntentBridge.onEndActiveCall = {
      calls.endCall()
    }
    BotroomIntentBridge.onStopMeetingRecording = {
      _ = meetingRecorder.stop()
    }
    syncSharedIntegrations()
    drainPendingIntents()
    Task { await drainSharedDrops() }
  }

  @MainActor
  private func drainPendingIntents() {
    if BotroomIntentBridge.pendingVoice, let target = pickTargetBot() {
      BotroomIntentBridge.pendingVoice = false
      calls.openVoiceMode(botId: target.bot.id, chatId: target.room.chatIds[target.bot.id])
    }
    if let pendingId = BotroomIntentBridge.pendingCallBotId, let target = pickTargetBot(id: pendingId) {
      BotroomIntentBridge.pendingCallBotId = nil
      Task {
        _ = await calls.startOutgoingCall(
          botId: target.bot.id,
          botName: target.bot.name,
          chatId: target.room.chatIds[target.bot.id]
        )
      }
    }
    if BotroomIntentBridge.pendingRecordMeeting, let target = pickTargetBot() {
      BotroomIntentBridge.pendingRecordMeeting = false
      Task {
        _ = await meetingRecorder.start(botName: target.bot.name)
        notifications.pendingLink = .bot(botId: target.bot.id)
      }
    }
  }

  @MainActor
  private func handleDeepLink(_ url: URL) {
    guard url.scheme?.lowercased() == "botroom" else { return }
    if account.receiveConnectLink(url) { return }
    let host = url.host?.lowercased()
    if host == "share" {
      Task { await drainSharedDrops() }
      return
    }
    if host == "chat" {
      let parts = url.pathComponents.filter { $0 != "/" }
      let card = URLComponents(url: url, resolvingAgainstBaseURL: false)?
        .queryItems?.first(where: { $0.name == "card" })?.value
      let cleanCard = (card?.isEmpty == false) ? card : nil
      if parts.count >= 2 {
        notifications.pendingLink = .conversation(botId: parts[0], chatId: parts[1], card: cleanCard)
      } else if let botId = parts.first {
        notifications.pendingLink = .bot(botId: botId)
      }
      return
    }
    if host == "meeting" {
      if let target = pickTargetBot() {
        notifications.pendingLink = .bot(botId: target.bot.id)
      }
      return
    }
    if host == "call", let botId = calls.activeBotId {
      if let chatId = calls.activeChatId {
        notifications.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
      } else {
        notifications.pendingLink = .bot(botId: botId)
      }
    }
  }

  @MainActor
  private func handleUserActivity(_ activity: NSUserActivity) {
    if activity.activityType == CSSearchableItemActionType {
      guard let identifier = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
            let link = SpotlightIndexer.deepLink(forUniqueIdentifier: identifier) else { return }
      notifications.pendingLink = link
      return
    }
    if activity.activityType == "xyz.planetaryescape.Botroom.conversation" {
      guard let botId = activity.userInfo?["botId"] as? String, !botId.isEmpty else { return }
      if let chatId = activity.userInfo?["chatId"] as? String, !chatId.isEmpty {
        notifications.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
      } else {
        notifications.pendingLink = .bot(botId: botId)
      }
    }
  }

  private static func makeAccount(info: [String: Any]) -> AccountStore {
    #if DEBUG
    if NativeHomeFixtureConfiguration.requested {
      do { return try NativeHomeFixtureConfiguration.makeAccount(currentBuild: info["CFBundleVersion"] as? String ?? "0") }
      catch { fatalError("Invalid native Home fixture: \(error)") }
    }
    #endif
    return AccountStore(
      auth: AuthClient(),
      vault: KeychainSessionVault(),
      profiles: FileProfileStore(),
      currentBuild: info["CFBundleVersion"] as? String ?? "0",
      allowLoopbackHTTP: (info["BotroomAllowsLoopbackHTTP"] as? String) == "YES"
    )
  }

  private var activeRoomActivityKey: String {
    guard let profile = account.currentProfile, let room = rooms.room(for: profile) else { return "" }
    let botsPart = room.bots.map { bot in
      "\(bot.id):\(bot.name):\(bot.roster?.pinned == true):\(bot.activity?.state ?? ""):\(bot.activity?.label ?? ""):\(bot.needsYou):\(bot.preview ?? "")"
    }.joined(separator: "|")
    let waitingPart = (room.attention.snapshot?.items ?? []).map { item in
      "\(item.id):\(item.section.rawValue):\(item.detail)"
    }.joined(separator: "|")
    let unread = room.attention.snapshot?.unreadChats.sorted().joined(separator: "|") ?? ""
    return "\(profile.partition)#\(appLock.covered)#\(room.hasFreshSnapshot)#\(unread)#\(room.attentionCount ?? 0)#\(botsPart)#\(waitingPart)"
  }

  var body: some Scene {
    #if os(macOS)
    Window("Botroom", id: MainWindow.id) {
      ZStack {
        RootView(store: account, rooms: rooms)
          .environment(settingsSelection)
          .environment(notifications)
          .environment(calls)
          .environment(appLock)
          .frame(minWidth: 900, minHeight: 600)
        if appLock.covered {
          AppLockCoverView(lock: appLock)
        }
      }
      .onAppear { wireAppIntegrations() }
      .onOpenURL { handleDeepLink($0) }
      .onContinueUserActivity(CSSearchableItemActionType) { handleUserActivity($0) }
      .onContinueUserActivity("xyz.planetaryescape.Botroom.conversation") { handleUserActivity($0) }
      .onChange(of: activeRoomActivityKey) { _, _ in
        syncSharedIntegrations()
        Task { await drainSharedDrops() }
      }
      .onChange(of: scenePhase) { _, phase in
        appLock.sceneChanged(phase)
        if phase == .active {
          drainPendingIntents()
          syncSharedIntegrations()
          Task { await drainSharedDrops() }
        }
      }
    }
    .defaultSize(width: 1280, height: 820)
    .windowToolbarStyle(.unified)
    .commandsRemoved()

    Window(Copy.room, id: RoomWindowScene.id) {
      RoomWindow(rooms: rooms, account: account)
        .environment(notifications)
    }
    .defaultSize(width: 960, height: 600)
    .windowResizability(.contentMinSize)

    MenuBarExtra {
      MenuBarPanel(rooms: rooms, account: account) {
        QuickEntryController.shared.open(fromMenu: true)
      }
        .environment(calls)
    } label: {
      MenuBarFaceLabel(rooms: rooms, account: account)
    }
    .menuBarExtraStyle(.window)
    .commands { BotroomCommands(account: account) }

    Settings {
      Group {
        if let profile = account.currentProfile {
          MacSettingsView(store: account, profile: profile, room: rooms.room(for: profile), selection: settingsSelection)
            .environment(account)
            .environment(notifications)
            .environment(calls)
        } else {
          Text(Copy.signInFirst)
            .padding(40)
        }
      }
      .modifier(AppearancePreferences())
      .foregroundStyle(Palette.foreground)
      .tint(Palette.primary)
      .toggleStyle(BotroomSwitchToggleStyle())
    }
    .windowToolbarStyle(.unified)
    #else
    WindowGroup {
      RootView(store: account, rooms: rooms)
        .environment(notifications)
        .environment(calls)
        .environment(appLock)
        .environment(recordings)
        .onAppear { wireAppIntegrations() }
        .onOpenURL { handleDeepLink($0) }
        .onContinueUserActivity(CSSearchableItemActionType) { handleUserActivity($0) }
        .onContinueUserActivity("xyz.planetaryescape.Botroom.conversation") { handleUserActivity($0) }
        .onChange(of: [hapticsEnabled, reduceMotion]) { _, _ in
          publishWatchContext()
        }
        .onChange(of: activeRoomActivityKey) { _, _ in
          syncWorkActivity()
          syncSharedIntegrations()
          Task { await drainSharedDrops() }
        }
        .onChange(of: scenePhase) { _, phase in
          appLock.sceneChanged(phase)
          if phase == .active {
            drainPendingIntents()
            syncSharedIntegrations()
            Task { await drainSharedDrops() }
          }
        }
    }
    #endif
  }
}
