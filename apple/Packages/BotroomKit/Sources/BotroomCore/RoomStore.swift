import BotroomContract
import Foundation
import Observation

@MainActor
@Observable
public final class RoomStore {
  public private(set) var bots: [RosterBot] = []
  public var rosterBots: [RosterBot] { bots.filter { !$0.groupOnly } }
  public private(set) var attentionCount: Int?
  public private(set) var timeZone: TimeZone?
  public private(set) var callsOn = false
  public var accountContext: String? { attention.context }
  public private(set) var hasLoaded = false
  public private(set) var cacheWriteFailed = false
  public var hasFreshSnapshot: Bool { flow.hasFreshSnapshot }
  public private(set) var connection: AccountStore.Connection = .live
  public private(set) var chatIds: [String: String] = [:]
  public private(set) var orderMovesLive = false
  public var waitingThread: WaitingThread?
  public internal(set) var appConnectionsAsked = 0
  public internal(set) var modelsAsked = 0
  @ObservationIgnored private var pendingLiveRead = false

  public let profile: ConnectionProfile
  public let groups: GroupRoomStore
  public let attention: AttentionStore
  public let viewSettings: ViewSettingsStore
  public let voicePreferences: VoicePreferencesStore
  public let timezonePreference: TimezoneStore
  public let models: ModelsStore
  public let aboutYou: AboutYouStore
  public let usage: UsageStore
  public let monthUsage: MonthUsageStore
  public let services: RoomServices
  public let search: SearchStore
  public let botProfiles: BotProfiles
  public let safety: SafetyCenter
  private let cookie: String
  private let openStream: @Sendable (BotroomAddress, String) -> any LiveStream
  private let openPresenceStream: @Sendable (BotroomAddress, String, StreamPresence) -> any LiveStream
  public private(set) var presence: StreamPresence?
  private let client: RosterClient
  private let cache: RosterCache
  private let onSignedOut: @MainActor () -> Void
  private let isCurrent: @MainActor () -> Bool
  private var live: (any LiveStream)?
  private var refetch: Task<Void, Never>?
  private var generation = 0
  private var stateRevision = 0
  private var activityPosition: LivePosition?
  private var retiredActivityEpochs: Set<String> = []
  private var flow = RoomLiveState()
  private var stopped: Bool { flow.isStopped }
  private var streamDown: Bool { flow.isStreamDown }
  @ObservationIgnored private var catchUps = 0
  @ObservationIgnored private var connectionBeforeCatchUp: AccountStore.Connection = .live
  @ObservationIgnored private var sessionEnded = false
  private var mayRead: Bool { !sessionEnded && (!stopped || catchUps > 0) }
  public private(set) var activityEpoch = 0
  public private(set) var messageInteractionRevision = 0
  public private(set) var conversationContextRevision = 0
  public private(set) var peopleDirectory: [Components.Schemas.PersonCard]?
  public private(set) var callHistory: [String: [Components.Schemas.CallRecord]] = [:]
  public private(set) var meetingHistory: [String: [Components.Schemas.MeetingRecord]] = [:]
  private var meetingRevisions: [String: Int] = [:]
  private var peopleRevision = 0
  private var conversationContexts: [String: ConversationContext] = [:]
  private var sourceBots: [RosterBot] = []
  public private(set) var runChats: [RunChat] = []
  public private(set) var botComputers: [String: BotComputerStatus] = [:]
  private var activities = ActivityTransitions()
  private var activityExpiry: Task<Void, Never>?
  private var grace: Task<Void, Never>?
  private let reconnectGrace: Duration
  private let transcripts: TranscriptClient
  @ObservationIgnored private var conversations: [ConversationStore] = []
  static let heldConversations = 3
  @ObservationIgnored private(set) var keptChats: [String: Int] = [:]
  @ObservationIgnored private var composers: [String: ComposerStore] = [:]
  @ObservationIgnored private var threadComposers: [String: ComposerStore] = [:]
  @ObservationIgnored private var messageInteractions: [String: MessageInteractionStore] = [:]
  @ObservationIgnored private var cardStores: [String: DecisionCardStore] = [:]
  @ObservationIgnored private var replySaves: [String: ReplySaveStore] = [:]
  private enum PinChange { case posting(Bool), confirming }
  @ObservationIgnored private var inFlightPins: [String: PinChange] = [:]
  @ObservationIgnored private var inFlightMutes: [String: Bool] = [:]
  @ObservationIgnored private var inFlightCalls: [String: Bool] = [:]
  public let commands: CommandClient
  private let storageBase: URL?
  @ObservationIgnored private let closedUpdates: ClosedConversationUpdates

  public init(profile: ConnectionProfile, cookie: String, client: RosterClient = RosterClient(),
              cache: RosterCache = RosterCache(), isCurrent: @escaping @MainActor () -> Bool = { true },
              reconnectGrace: Duration = .seconds(2), transcripts: TranscriptClient = TranscriptClient(),
              openStream: @escaping @Sendable (BotroomAddress, String) -> any LiveStream = { LiveConnection(address: $0, cookie: $1) },
              openPresenceStream: @escaping @Sendable (BotroomAddress, String, StreamPresence) -> any LiveStream = { LiveConnection(address: $0, cookie: $1, presence: $2) },
              commands: CommandClient = CommandClient(), storageBase: URL? = nil, groups: GroupClient? = nil,
              closedCheckSpacing: Duration = .seconds(10),
              onSignedOut: @escaping @MainActor () -> Void) {
    self.groups = GroupRoomStore(address: profile.address, cookie: cookie, partition: profile.partition, client: groups ?? GroupClient(http: client.http),
      cache: cache.groups(partition: profile.partition), storageBase: storageBase, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.attention = AttentionStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.viewSettings = ViewSettingsStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.voicePreferences = VoicePreferencesStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.timezonePreference = TimezoneStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.models = ModelsStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.aboutYou = AboutYouStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.usage = UsageStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.monthUsage = MonthUsageStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.services = RoomServices(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.search = SearchStore(address: profile.address, cookie: cookie, http: client.http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    let profileLinks = BotProfileLinks()
    self.botProfiles = BotProfiles(address: profile.address, cookie: cookie, http: client.http, links: profileLinks, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.safety = SafetyCenter(address: profile.address, cookie: cookie, http: client.http, chatId: { profileLinks.chatId($0) }, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.transcripts = transcripts
    self.commands = commands
    self.storageBase = storageBase
    self.isCurrent = isCurrent
    self.openStream = openStream
    self.openPresenceStream = openPresenceStream
    self.reconnectGrace = reconnectGrace
    self.profile = profile
    self.cookie = cookie
    self.client = client
    self.cache = cache
    self.onSignedOut = onSignedOut
    self.closedUpdates = ClosedConversationUpdates(cache: cache.transcripts(partition: profile.partition), spacing: closedCheckSpacing) { chatId, cursor, view in
      await transcripts.read(profile.address, cookie: cookie, chatId: chatId, cursor: cursor, view: view)
    }
    self.closedUpdates.mayRead = { [weak self] chatId in
      guard let self, self.isCurrent(), self.mayRead else { return false }
      return self.chatIds.values.contains(chatId) || self.keptChats[chatId] != nil
    }
    self.closedUpdates.view = { [weak self] in self?.viewSettings.confirmed == true ? .nerd : .standard }
    self.closedUpdates.onUpdated = { [weak self] update in
      self?.conversations.first { $0.chatId == update.chatId }?.adopt(update)
    }
    self.closedUpdates.isFollowed = { [weak self] chatId in
      self?.conversations.contains { $0.chatId == chatId && $0.isFollowing } ?? true
    }
    self.closedUpdates.onRemoved = { [weak self] chatId in
      self?.conversations.first { $0.chatId == chatId }?.forgetClearedTranscript()
    }
    self.closedUpdates.onSignedOut = { [weak self] in self?.onSignedOut() }
    self.viewSettings.didConfirm = { [weak self] nerd in
      guard let self else { return }
      if self.hasLoaded {
        let saved = self.cache.save(self.sourceBots, partition: self.profile.partition, chatIds: self.chatIds, timeZone: self.timeZone, nerdView: nerd)
        self.cacheWriteFailed = self.cacheWriteFailed || !saved
      }
      for conversation in self.conversations {
        Task { [weak self] in
          guard let self, !self.stopped, self.isCurrent() else { return }
          await conversation.setView(self.viewSettings.confirmed == true ? .nerd : .standard)
        }
      }
    }
    profileLinks.chatId = { [weak self] in self?.chatIds[$0] }
    profileLinks.context = { [weak self] in self?.accountContext }
    profileLinks.openChat = { [weak self] in await self?.openChat(forBot: $0) }
    profileLinks.changed = { [weak self] in
      guard let self else { return }
      self.conversationContextRevision &+= 1
      await self.read()
      await self.models.invalidate()
    }
    profileLinks.cleared = { [weak self] chatId in
      self?.messageInteractionRevision &+= 1
      self?.conversations.first { $0.chatId == chatId }?.followTail()
      self?.closedUpdates.request([chatId])
    }
    profileLinks.transcriptIsEmpty = { chatId in
      guard case .page(let page) = await transcripts.read(profile.address, cookie: cookie, chatId: chatId, cursor: .tail, limit: 1) else { return nil }
      return page.window.total == 0
    }
    self.attention.changed = { [weak self] in await self?.refreshAttention() }
    self.timezonePreference.didConfirm = { [weak self] in self?.scheduleRead() }
    self.voicePreferences.context = { [weak self] in self?.accountContext }
    self.services.didChangeModels = { [weak self] in Task { await self?.models.invalidate() } }
    self.models.didChangeChat = { [weak self] in self?.conversationContextRevision &+= 1 }
    if let cached = cache.loadSnapshot(partition: profile.partition) {
      viewSettings.restore(cached.nerdView)
      bots = cached.bots
      sourceBots = cached.bots
      chatIds = cached.chatIds
      timeZone = cached.timeZone
      hasLoaded = true
    }
  }

  public var isStreaming: Bool { flow.isStreaming }

  public func acknowledgement(forBot botId: String, chatId: String?) -> String? {
    let targetId = chatId ?? chatIds[botId]
    guard let targetId,
          let chat = runChats.first(where: { $0.id == targetId && $0.botId == botId }),
          chat.busy == true,
          chat.lastRunStatus == "running",
          let receipt = chat.acknowledgement,
          receipt.runId == chat.lastRunId else { return nil }
    if let deadline = chat.runDeadline, Date().timeIntervalSince1970 * 1000 >= deadline { return nil }
    return receipt.displayText
  }

  public func start() async {
    apply(live: .started)
    groups.start()
    voicePreferences.activate()
    timezonePreference.activate()
    models.activate()
    aboutYou.activate()
    usage.activate()
    monthUsage.activate()
    services.activate()
    botProfiles.activate()
    safety.activate()
    guard !stopped, isCurrent() else { return }
    for conversation in conversations where conversation.isOpen {
      conversation.followTail(immediate: true)
    }
    closedUpdates.follow(deskChats)
    await read()
    guard !stopped, isCurrent() else { return }
    if live == nil {
      let connection = makeStream()
      live = connection
      await connection.start { [weak self] signal in
        await self?.handle(signal)
      }
    }
    guard !stopped, isCurrent() else { return }
    Task { await viewSettings.resume() }
    Task { await voicePreferences.invalidate() }
    Task { await timezonePreference.invalidate() }
    Task { await models.invalidate() }
    Task { await aboutYou.invalidate() }
    Task { await usage.invalidate() }
    Task { await monthUsage.invalidate() }
    services.invalidate()
    botProfiles.invalidate()
    safety.invalidate()
  }

  public func prefetch(payload: PushPayload) {
    guard isCurrent() else { return }
    prefetch(link: payload.link)
    guard let body = payload.body?.trimmingCharacters(in: .whitespacesAndNewlines), !body.isEmpty else { return }
    let targetChatId: String? =
      if let chatId = payload.resolvedChatId, !chatId.isEmpty {
        chatId
      } else if let botId = payload.botId {
        chatIds[botId]
      } else {
        nil
      }
    guard let targetChatId else { return }
    let rawBotName = payload.botName?.trimmingCharacters(in: .whitespacesAndNewlines)
    let title = (rawBotName?.isEmpty == false ? rawBotName : nil)
      ?? payload.botId.flatMap { id in bots.first(where: { $0.id == id })?.name }
      ?? "Botroom"
    let preview = NotificationPreview(
      title: title,
      body: body,
      cardId: payload.cardId,
      isNeedsYou: payload.isNeedsYou
    )
    conversation(chatId: targetChatId).showNotificationPreview(preview)
  }

  public func prefetch(link: DeepLink) {
    guard isCurrent() else { return }
    switch link {
    case .conversation(let botId, let chatId, let card):
      let target = chatId.isEmpty ? chatIds[botId] : chatId
      guard let target else { return }
      let cardStore = cards(chatId: target)
      Task { await cardStore.refresh() }
      let conv = conversation(chatId: target)
      let anchor = card.flatMap(ConversationAnchor.init(card:))
      conv.prefetch(anchor: anchor, cards: cardStore)
    case .bot(let botId):
      guard let chatId = chatIds[botId] else { return }
      let cardStore = cards(chatId: chatId)
      Task { await cardStore.refresh() }
      conversation(chatId: chatId).followTail(immediate: true)
    case .group(let id, _):
      if let store = groups.conversation(for: id) {
        Task { await store.refresh() }
      }
    case .home:
      break
    }
  }

  private func makeStream() -> any LiveStream {
    presence.map { openPresenceStream(profile.address, cookie, $0) } ?? openStream(profile.address, cookie)
  }

  public func setPresence(_ next: StreamPresence?) async {
    guard next != presence else { return }
    presence = next
    guard !stopped, let old = live else { return }
    live = nil
    await old.stop()
    guard !stopped, live == nil else { return }
    let connection = makeStream()
    live = connection
    await connection.start { [weak self] signal in
      await self?.handle(signal)
    }
  }

  public func endSession() {
    sessionEnded = true
    groups.endSession()
    voicePreferences.suspend()
    timezonePreference.suspend()
    models.suspend()
    aboutYou.suspend()
    usage.suspend()
    monthUsage.suspend()
    services.suspend()
    search.endSession()
    botProfiles.endSession()
    safety.suspend()
    attention.endSession()
    peopleDirectory = nil
    callHistory.removeAll()
    meetingHistory.removeAll()
    meetingRevisions.removeAll()
    conversationContexts.removeAll()
    viewSettings.suspend()
    flushDrafts()
    for composer in composers.values { composer.invalidate() }
    for composer in threadComposers.values { composer.invalidate() }
    for store in messageInteractions.values { store.invalidate() }
    cardStores.removeAll()
    for store in replySaves.values { store.invalidate() }
    replySaves.removeAll()
    for conversation in conversations { conversation.attention?.invalidate(); conversation.close() }
    generation += 1
    closedUpdates.stop()
    apply(live: .sessionEnded)
    clearArrivals()
  }

  public func stop() async {
    groups.stop()
    voicePreferences.suspend()
    timezonePreference.suspend()
    models.suspend()
    aboutYou.suspend()
    usage.suspend()
    monthUsage.suspend()
    services.suspend()
    botProfiles.suspend()
    safety.suspend()
    viewSettings.suspend()
    flushDrafts()
    apply(live: .stopped)
    clearArrivals()
    generation += 1
    closedUpdates.stop()
    refetch?.cancel()
    refetch = nil
    grace?.cancel()
    grace = nil
    let connection = live
    live = nil
    await connection?.stop()
  }

  public func read() async { await read(live: false) }

  public func catchUp(chatId: String? = nil) async {
    guard isCurrent(), !sessionEnded else { return }
    if catchUps == 0 { connectionBeforeCatchUp = connection }
    catchUps += 1
    defer {
      catchUps -= 1
      if stopped, catchUps == 0 {
        apply(live: .stopped)
        connection = connectionBeforeCatchUp
      }
    }
    await read()
    for conversation in conversations where conversation.isOpen && (chatId == nil || conversation.chatId == chatId) {
      await conversation.sync()
    }
    await closedUpdates.bringUpToDate(deskChats.filter { chatId == nil || $0 == chatId })
  }

  private var deskChats: [String] { bots.compactMap { chatIds[$0.id] } }

  @discardableResult private func read(live: Bool) async -> RosterSnapshot? {
    let started = generation
    let revision = stateRevision
    let readStarted = ContinuousClock.now
    let result = await client.read(profile.address, cookie: cookie)
    guard started == generation, mayRead, !Task.isCancelled, isCurrent() else { return nil }
    guard revision == stateRevision else { scheduleRead(); return nil }
    switch result {
    case .snapshot(let snapshot):
      let position = LivePosition(snapshot.position)
      if let position {
        guard !retiredActivityEpochs.contains(position.epoch) else { scheduleRead(); return nil }
        if let previous = activityPosition {
          if position.epoch != previous.epoch {
            retiredActivityEpochs.insert(previous.epoch)
            clearArrivals()
          } else if position.cursor < previous.cursor { scheduleRead(); return nil }
        }
        activityPosition = position
      }
      stateRevision &+= 1
      for bot in snapshot.bots where bot.activity != bots.first(where: { $0.id == bot.id })?.activity {
        composers[bot.id]?.activityChanged()
        for composer in threadComposers.values where composer.botId == bot.id { composer.activityChanged() }
      }
      runChats = snapshot.chats
      botComputers = snapshot.botComputers
      sourceBots = snapshot.bots.map { bot in
        var bot = bot
        let chatId = bot.activity?.chatId ?? snapshot.chatIds[bot.id]
        bot.runId = runChats.first { $0.botId == bot.id && $0.id == chatId }?.lastRunId
        if case .posting(let pinned)? = inFlightPins[bot.id] { bot.roster?.pinned = pinned }
        if let muted = inFlightMutes[bot.id] { bot.notificationsMuted = muted }
        if let callOn = inFlightCalls[bot.id] { bot.callOnNeedsYou = callOn }
        return bot
      }
      if flow.holdsActivityTransitions { activities = ActivityTransitions(); activityEpoch &+= 1 }
      apply(live: .snapshotApplied(readStarted: readStarted))
      let order = sourceBots.map(\.id)
      if order != bots.map(\.id) { orderMovesLive = live && hasLoaded && !bots.isEmpty }
      refreshActivities()
      attentionCount = snapshot.attentionCount
      if let latest = snapshot.attention { attention.adopt(latest) }
      timeZone = snapshot.timeZone
      callsOn = snapshot.callsOn
      let allowed = Set(snapshot.chatIds.values).union(keptChats.keys)
      for (chatId, store) in messageInteractions where !allowed.contains(chatId) { store.invalidate() }
      messageInteractions = messageInteractions.filter { allowed.contains($0.key) }
      for conversation in conversations where !allowed.contains(conversation.chatId) { conversation.attention?.invalidate(); conversation.close() }
      conversations.removeAll { !allowed.contains($0.chatId) }
      if chatIds != snapshot.chatIds { chatIds = snapshot.chatIds }
      hasLoaded = true
      connection = streamDown ? .reconnecting : .live
      let saved = cache.save(snapshot.bots, partition: profile.partition, chatIds: chatIds, timeZone: timeZone, nerdView: viewSettings.confirmed)
      let retained = cache.transcripts(partition: profile.partition).retain(chatIds: allowed)
      cacheWriteFailed = !saved || !retained
      return snapshot
    case .signedOut:
      onSignedOut()
    case .offline:
      connection = .offline
    case .notBotroom, .unreachable:
      connection = .unreachable
    }
    return nil
  }

  func handle(_ signal: LiveConnection.Signal) {
    guard !stopped, isCurrent() else { return }
    switch signal {
    case .opened:
      let reconnected = streamDown
      stateRevision &+= 1
      apply(live: .streamOpened)
      grace?.cancel()
      grace = nil
      connection = flow.hasFreshSnapshot ? .live : .updating
      if reconnected {
        Task { await viewSettings.refresh() }
        Task { await voicePreferences.invalidate() }
        Task { await timezonePreference.invalidate() }
        Task { await models.invalidate() }
        Task { await aboutYou.invalidate() }
        Task { await usage.invalidate() }
        Task { await monthUsage.invalidate() }
        services.invalidate()
        botProfiles.invalidate()
        safety.invalidate()
        messageInteractionRevision &+= 1
        pendingLiveRead = false
        scheduleRead()
        for conversation in conversations {
          conversation.followTail(immediate: true)
          Task { await conversation.attention?.refresh(window: conversation.window) }
        }
        refreshCards()
        groups.follow()
      }
      closedUpdates.follow(deskChats)
    case .dropped:
      apply(live: .streamDropped)
      clearArrivals()
      startGrace()
    case .signedOut:
      onSignedOut()
    case .event(let event):
      apply(event)
    }
  }

  func apply(_ event: LiveEvent) {
    if ["settings.changed", "chat.updated", "reset"].contains(event.type) {
      conversationContextRevision &+= 1
    }
    if event.type == "settings.changed" || event.type == "reset" { Task { await viewSettings.refresh() } }
    if event.type == "settings.changed" || event.type == "reset" { Task { await voicePreferences.invalidate() } }
    if event.type == "settings.changed" || event.type == "reset" { Task { await timezonePreference.invalidate() } }
    if event.type == "settings.changed" || event.type == "reset" { Task { await models.invalidate() } }
    if event.type == "settings.changed" || event.type == "reset" { Task { await aboutYou.invalidate() } }
    if event.type == "settings.changed" || event.type == "reset" { Task { await usage.invalidate(); await monthUsage.invalidate() } }
    if event.type == "settings.changed" || event.type == "reset" { services.invalidate() }
    if ["settings.changed", "chat.updated", "reset"].contains(event.type) { botProfiles.invalidate(); safety.invalidate() }
    botProfiles.follow(event.type)
    if ["attention.changed", "chat.updated", "reset"].contains(event.type) { refreshCards() }
    if event.type == "attention.changed" || event.type == "reset" {
      for conversation in conversations {
        Task { await conversation.attention?.refresh(window: conversation.window) }
      }
    }
    if event.type == "chat.updated" || event.type == "reset" {
      messageInteractionRevision &+= 1
    }
    if event.type == "chat.updated", let chatId = event.resources["chatId"]?.text { closedUpdates.request([chatId]) }
    if event.type == "reset" { closedUpdates.follow(deskChats) }
    if event.type == "bot.activity", let botId = event.botId, let activity = event.data?.activity,
       let index = sourceBots.firstIndex(where: { $0.id == botId }) {
      guard acceptActivityPosition(event) else { return }
      stateRevision &+= 1
      if bots[index].activity != activity {
        composers[botId]?.activityChanged()
        for composer in threadComposers.values where composer.botId == botId { composer.activityChanged() }
      }
      sourceBots[index].activity = activity
      refreshActivities(confirm: false)
      scheduleRead()
      return
    }
    if ["group.updated", "attention.changed", "reset"].contains(event.type) {
      groups.follow()
    }
    if event.type == "transcript.appended" || event.type == "transcript.live" {
      let immediate = event.type == "transcript.appended"
      if let chatId = event.resources["chatId"]?.text {
        let isDeskChat = chatIds.values.contains(chatId)
        if !isDeskChat { groups.refreshConversations() }
        conversations.first { $0.chatId == chatId }?.followTail(immediate: immediate)
        if immediate, isDeskChat {
          closedUpdates.follow([chatId])
          scheduleRead(live: true)
        }
      } else {
        groups.refreshConversations()
      }
      return
    }
    if event.type == "reset" {
      clearArrivals()
      for conversation in conversations { conversation.followTail() }
    }
    switch event.type {
    case "bot.activity", "bot.roster.changed", "attention.changed", "settings.changed", "chat.updated", "group.updated", "jobs.changed":
      scheduleRead(live: true)
    case "reset":
      pendingLiveRead = false
      scheduleRead()
    default:
      break
    }
  }

  private func apply(live event: RoomLiveEvent) { flow = RoomLiveMachine.transition(flow, event) }

  private func clearArrivals() {
    stateRevision &+= 1
    activityEpoch &+= 1
    apply(live: .arrivalsCleared)
    activities = ActivityTransitions()
    activityExpiry?.cancel()
    activityExpiry = nil
    bots = sourceBots
  }

  private func acceptActivityPosition(_ event: LiveEvent) -> Bool {
    guard let position = LivePosition(event.position) else { clearArrivals(); scheduleRead(); return false }
    if retiredActivityEpochs.contains(position.epoch) { return false }
    if let previous = activityPosition {
      if position.epoch != previous.epoch {
        clearArrivals()
        scheduleRead()
        return false
      }
      if position.cursor <= previous.cursor { return false }
    }
    activityPosition = position
    return true
  }

  private func refreshActivities(confirm: Bool = true) {
    if !confirm && flow.holdsActivityTransitions {
      activityEpoch &+= 1
      bots = sourceBots
      return
    }
    activities.update(sourceBots, chats: confirm ? runChats : [], now: .now)
    bots = sourceBots.map { activities.shown($0) }
    activityExpiry?.cancel()
    activityExpiry = nil
    if let expiry = activities.nextExpiry {
      activityExpiry = Task { [weak self] in
        try? await Task.sleep(for: .seconds(max(0, expiry.timeIntervalSinceNow)))
        guard !Task.isCancelled, let self, !self.stopped, self.isCurrent() else { return }
        self.refreshActivities(confirm: false)
      }
    }
  }

  public func conversation(forBot botId: String) -> ConversationStore? {
    guard let chatId = chatIds[botId] else { return nil }
    return conversation(chatId: chatId)
  }

  public func conversation(chatId: String) -> ConversationStore {
    if let index = conversations.firstIndex(where: { $0.chatId == chatId }) {
      let held = conversations.remove(at: index)
      conversations.append(held)
      return held
    }
    let made = ConversationStore(chatId: chatId, address: profile.address, cookie: cookie, client: transcripts,
                                 cache: cache.transcripts(partition: profile.partition), view: viewSettings.confirmed == true ? .nerd : .standard,
                                 attention: ConversationAttention(chatId: chatId, address: profile.address, cookie: cookie,
                                                                  http: transcripts.http, isCurrent: { [weak self] in
      self?.isCurrent() == true && self?.stopped == false
    }, onSignedOut: { [weak self] in
      guard let self, !self.stopped, self.isCurrent() else { return }
      self.onSignedOut()
    }, onReceipt: { [weak self] ids in self?.didConfirmReceipts(chatId: chatId, eventIds: ids) })) { [weak self] in
      guard let self, !self.stopped, self.isCurrent() else { return }
      self.onSignedOut()
    }
    made.attention?.snapshot = { [weak self] in self?.attention.snapshot }
    made.closedBeforeReading = { [weak self] in self?.closedUpdates.follow([chatId]) }
    conversations.append(made)
    if conversations.count > Self.heldConversations, let oldest = conversations.firstIndex(where: { keptChats[$0.chatId] == nil }) {
      conversations.remove(at: oldest).close()
    }
    return made
  }

  public func keepConversation(chatId: String) async {
    keptChats[chatId, default: 0] += 1
    defer {
      let left = (keptChats[chatId] ?? 1) - 1
      keptChats[chatId] = left > 0 ? left : nil
    }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func composer(forBot botId: String) -> ComposerStore {
    if let held = composers[botId] { return held }
    let made = ComposerStore(
      botId: botId, address: profile.address, cookie: cookie, partition: profile.partition, client: commands, storageBase: storageBase,
      chatId: { [weak self] in self?.chatIds[botId] },
      openChat: { [weak self] in await self?.openChat(forBot: botId) },
      window: { [weak self] in
        guard let self, let chatId = self.chatIds[botId] else { return nil }
        return self.conversations.first { $0.chatId == chatId }?.window
      },
      snapshotRun: { [weak self] in
        guard let self, let chatId = self.chatIds[botId], let started = self.flow.snapshotStartedAt,
              let runId = self.runChats.first(where: { $0.botId == botId && $0.id == chatId })?.lastRunId else { return nil }
        return (runId, started)
      },
      snapshotStopRetry: { [weak self] in
        guard let self, let chatId = self.chatIds[botId] else { return nil }
        return self.runChats.first { $0.id == chatId }?.stopRetry
      },
      refreshAfterStopRefusal: { [weak self] in self?.scheduleRead(live: true) },
      isCurrent: { [weak self] in self?.isCurrent() == true },
      onSignedOut: { [weak self] in
        guard let self, !self.stopped, self.isCurrent() else { return }
        self.onSignedOut()
      })
    composers[botId] = made
    return made
  }

  public func canWrite(inThread chatId: String) -> Bool {
    guard let chat = runChats.first(where: { $0.id == chatId }) else { return false }
    return chat.canSend == true && chat.groupId == nil
  }

  public func existingComposer(forThread chatId: String) -> ComposerStore? {
    threadComposers[chatId]
  }

  public func composer(forThread chatId: String, botId: String) -> ComposerStore {
    if let held = threadComposers[chatId], held.botId == botId { return held }
    let made = ComposerStore(
      botId: botId, address: profile.address, cookie: cookie, partition: profile.partition, client: commands, storageBase: storageBase, thread: chatId,
      chatId: { chatId },
      openChat: { chatId },
      window: { [weak self] in self?.conversations.first { $0.chatId == chatId }?.window },
      snapshotRun: { [weak self] in
        guard let self, let started = self.flow.snapshotStartedAt,
              let runId = self.runChats.first(where: { $0.botId == botId && $0.id == chatId })?.lastRunId else { return nil }
        return (runId, started)
      },
      snapshotStopRetry: { [weak self] in self?.runChats.first { $0.id == chatId }?.stopRetry },
      refreshAfterStopRefusal: { [weak self] in self?.scheduleRead(live: true) },
      isCurrent: { [weak self] in self?.isCurrent() == true },
      onSignedOut: { [weak self] in
        guard let self, !self.stopped, self.isCurrent() else { return }
        self.onSignedOut()
      })
    threadComposers[chatId] = made
    return made
  }

  public func cards(chatId: String) -> DecisionCardStore {
    if let store = cardStores[chatId] { return store }
    let store = DecisionCardStore(chatId: chatId, profile: profile, cookie: cookie, notifications: NotificationsClient(http: client.http), commands: commands,
                                  isCurrent: { [weak self] in self?.isCurrent() == true && self?.stopped == false },
                                  isHeld: { [weak self] in self?.connection != .live || self?.hasFreshSnapshot != true },
                                  onSignedOut: { [weak self] in
      guard let self, !self.stopped, self.isCurrent() else { return }
      self.onSignedOut()
    })
    cardStores[chatId] = store
    return store
  }

  public func conversationFiles(forBot botId: String) -> ConversationFilesStore? {
    guard let chatId = chatIds[botId] else { return nil }
    return conversationFiles(chatId: chatId)
  }

  public func conversationFiles(chatId: String) -> ConversationFilesStore {
    ConversationFilesStore(chatId: chatId, address: profile.address, cookie: cookie, http: commands.http,
                                  isCurrent: { [weak self] in self?.isCurrent() == true && self?.stopped == false },
                                  onSignedOut: { [weak self] in
      guard let self, !self.stopped, self.isCurrent() else { return }
      self.onSignedOut()
    })
  }

  public func replySaves(botId: String, chatId: String) -> ReplySaveStore {
    if let store = replySaves[chatId] { return store }
    let store = ReplySaveStore(botId: botId, chatId: chatId, address: profile.address, cookie: cookie, http: commands.http,
                               isCurrent: { [weak self] in self?.isCurrent() == true && self?.stopped == false },
                               onSignedOut: { [weak self] in
      guard let self, !self.stopped, self.isCurrent() else { return }
      self.onSignedOut()
    })
    replySaves[chatId] = store
    return store
  }

  private func refreshAttention() async {
    await read()
    groups.follow()
  }

  private func refreshCards() {
    for store in cardStores.values { Task { await store.refresh(force: true) } }
  }

  public func interactions(chatId: String) -> MessageInteractionStore {
    if let store = messageInteractions[chatId] { return store }
    let store = MessageInteractionStore(chatId: chatId, address: profile.address, cookie: cookie, partition: profile.partition,
                                       http: commands.http, storageBase: storageBase, isCurrent: isCurrent,
                                       onSignedOut: { [weak self] in
      guard let self, !self.stopped, self.isCurrent() else { return }
      self.onSignedOut()
    })
    messageInteractions[chatId] = store
    return store
  }

  public func readAloudSettings() async throws(ReadAloudFailure) -> ReadAloudSettings {
    guard isCurrent() else { throw .failed("Reconnect before using Listen.") }
    do throws(ReadAloudFailure) {
      let result = try await VoiceClient(http: commands.http).settings(profile.address, cookie: cookie)
      guard isCurrent(), !Task.isCancelled else { throw ReadAloudFailure.failed("Listen stopped.") }
      return result
    } catch {
      if isCurrent(), case .signedOut = error { onSignedOut() }
      throw error
    }
  }

  public func readMessageImage(_ source: MessageImageSource) async throws(MessageMediaFailure) -> Data {
    guard isCurrent(), !stopped else { throw .unavailable }
    let started = generation
    do throws(MessageMediaFailure) {
      let bytes = try await MessageMediaClient(http: commands.http).image(source, address: profile.address, cookie: cookie)
      guard isCurrent(), !stopped, generation == started, !Task.isCancelled else { throw MessageMediaFailure.unavailable }
      return bytes
    } catch {
      guard isCurrent(), !stopped, generation == started else { throw .unavailable }
      if error == .signedOut { onSignedOut() }
      throw error
    }
  }

  public func conversationContext(forBot botId: String) -> ConversationContext? {
    guard isCurrent(), !stopped, bots.contains(where: { $0.id == botId }),
          let context = conversationContexts[botId], context.chatId == chatIds[botId] else { return nil }
    return context
  }

  @discardableResult public func readConversationContext(botId: String) async -> ConversationContext? {
    guard isCurrent(), !stopped, bots.contains(where: { $0.id == botId }) else { return nil }
    let started = generation
    let revision = conversationContextRevision
    let chatId = chatIds[botId]
    let result = await ConversationContextClient(http: client.http).read(address: profile.address, cookie: cookie, botId: botId, chatId: chatId)
    guard isCurrent(), !stopped, generation == started, conversationContextRevision == revision, chatIds[botId] == chatId,
          bots.contains(where: { $0.id == botId }), !Task.isCancelled else { return nil }
    switch result {
    case .context(let context): conversationContexts[botId] = context; return context
    case .signedOut: onSignedOut(); return nil
    case .unavailable: return nil
    }
  }

  public func readThreadContext(chatId: String, botId: String) async -> ConversationContext? {
    guard isCurrent(), !stopped, canWrite(inThread: chatId) else { return nil }
    let started = generation
    let revision = conversationContextRevision
    let result = await ConversationContextClient(http: client.http).read(address: profile.address, cookie: cookie, botId: botId, chatId: chatId)
    guard isCurrent(), !stopped, generation == started, conversationContextRevision == revision,
          canWrite(inThread: chatId), !Task.isCancelled else { return nil }
    switch result {
    case .context(let context): return context
    case .signedOut: onSignedOut(); return nil
    case .unavailable: return nil
    }
  }

  public func readAloudAudio(_ text: String, chatId: String?) async throws(ReadAloudFailure) -> ReadAloudAudio {
    guard isCurrent(), let context = accountContext else { throw .failed("Reconnect before using Listen.") }
    do throws(ReadAloudFailure) {
      let result = try await VoiceClient(http: commands.http).speak(text, address: profile.address, cookie: cookie, context: context, chatId: chatId)
      guard isCurrent(), !Task.isCancelled else { throw ReadAloudFailure.failed("Listen stopped.") }
      return result
    } catch {
      if isCurrent(), case .signedOut = error { onSignedOut() }
      throw error
    }
  }

  public func prepareReadAloud(_ text: String, chatId: String?, mode: String = "full") async throws(ReadAloudFailure) -> PreparedNarration {
    guard isCurrent(), let context = accountContext else { throw .failed("Reconnect before using Listen.") }
    do throws(ReadAloudFailure) {
      let result = try await VoiceClient(http: commands.http).prepare(text, address: profile.address, cookie: cookie, context: context, chatId: chatId, mode: mode)
      guard isCurrent(), !Task.isCancelled else { throw ReadAloudFailure.failed("Listen stopped.") }
      return result
    } catch {
      if isCurrent(), case .signedOut = error { onSignedOut() }
      throw error
    }
  }

  public func openChat(forBot botId: String) async -> String? {
    guard isCurrent() else { return nil }
    if let known = chatIds[botId] { return known }
    let result = await commands.openDesk(profile.address, cookie: cookie, botId: botId)
    guard isCurrent() else { return nil }
    switch result {
    case .opened(let chatId):
      stateRevision &+= 1
      chatIds[botId] = chatId
      cacheWriteFailed = !cache.save(sourceBots, partition: profile.partition, chatIds: chatIds, timeZone: timeZone, nerdView: viewSettings.confirmed)
      return chatId
    case .signedOut: onSignedOut(); return nil
    case .failed: return nil
    }
  }

  public func details(runId: String) async -> RunDetailsRead {
    guard isCurrent() else { return .failed }
    let result = await commands.details(profile.address, cookie: cookie, runId: runId)
    guard isCurrent(), !Task.isCancelled else { return .failed }
    if case .signedOut = result { onSignedOut() }
    return result
  }

  public func flushDrafts() {
    for composer in composers.values { composer.flushDraft() }
    for composer in threadComposers.values { composer.flushDraft() }
    groups.flushDrafts()
  }

  private func startGrace() {
    guard grace == nil else { return }
    let started = generation
    grace = Task { [weak self, reconnectGrace] in
      try? await Task.sleep(for: reconnectGrace)
      guard !Task.isCancelled, let self, started == self.generation, self.streamDown else { return }
      self.grace = nil
      await self.read()
    }
  }

  private func didConfirmReceipts(chatId: String, eventIds: [Int]) {
    attention.markReceiptsRead(chatId: chatId, eventIds: eventIds)
    if attention.snapshot?.firstUnreadReply(chatId: chatId) == nil {
      for index in sourceBots.indices where chatIds[sourceBots[index].id] == chatId && sourceBots[index].roster?.signal == .reply {
        sourceBots[index].roster?.signal = nil
      }
      for index in bots.indices where chatIds[bots[index].id] == chatId && bots[index].roster?.signal == .reply {
        bots[index].roster?.signal = nil
      }
    }
    scheduleRead()
  }

  private func scheduleRead(live: Bool = false) {
    refetch?.cancel()
    pendingLiveRead = pendingLiveRead || live
    refetch = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(60))
      guard !Task.isCancelled, let self else { return }
      let live = self.pendingLiveRead
      self.pendingLiveRead = false
      await self.read(live: live)
    }
  }

  public func setPin(botId: String, pinned: Bool) async -> RosterPinOutcome {
    guard isCurrent(), !stopped, inFlightPins[botId] == nil, let placement = sourceBots.first(where: { $0.id == botId })?.roster else {
      return .failed(Self.pinFailed)
    }
    guard placement.pinned != pinned else { return .saved }
    guard connection != .offline else { return .offline }
    let previous = placement.pinned
    inFlightPins[botId] = .posting(pinned)
    defer { inFlightPins.removeValue(forKey: botId) }
    showPinned(pinned, botId: botId)
    let started = generation
    let reply = await client.setPin(profile.address, cookie: cookie, botId: botId, pinned: pinned, expectedRevision: placement.revision)
    inFlightPins[botId] = .confirming
    guard started == generation, !stopped, isCurrent() else {
      showPinned(previous, botId: botId)
      return .failed(Self.pinFailed)
    }
    switch reply {
    case .signedOut:
      showPinned(previous, botId: botId)
      onSignedOut()
      return .failed(Self.pinFailed)
    case .offline:
      showPinned(previous, botId: botId)
      return .offline
    case .saved:
      await read(live: true)
      return .saved
    case .stale(let message), .failed(let message?):
      showPinned(previous, botId: botId)
      await read(live: true)
      return .failed(message)
    case .unknown, .failed(nil):
      showPinned(previous, botId: botId)
      guard let snapshot = await read(live: true), started == generation, !stopped, isCurrent(),
            snapshot.bots.first(where: { $0.id == botId })?.roster?.pinned == pinned else {
        return .failed(Self.pinFailed)
      }
      return .saved
    }
  }

  private func showPinned(_ pinned: Bool, botId: String) {
    if let index = sourceBots.firstIndex(where: { $0.id == botId }) { sourceBots[index].roster?.pinned = pinned }
    if let index = bots.firstIndex(where: { $0.id == botId }) { bots[index].roster?.pinned = pinned }
  }

  static let pinFailed = "Could not save your pin."

  public func setNotificationsMuted(_ muted: Bool, botId: String) async -> ChangeOutcome {
    let unconfirmed = "Botroom could not confirm the notification change."
    guard isCurrent(), !stopped else { return .dropped }
    guard let previous = sourceBots.first(where: { $0.id == botId })?.notificationsMuted else { return .refused(unconfirmed) }
    guard previous != muted else { return .done }
    inFlightMutes[botId] = muted
    showMuted(muted, botId: botId)
    let started = generation
    let reply = await NotificationsClient(http: client.http).setMuted(muted, botId: botId, operationId: CommandClient.newOperationId(),
                                                                      at: profile.address, cookie: cookie)
    inFlightMutes.removeValue(forKey: botId)
    guard started == generation, !stopped, isCurrent() else { return .dropped }
    switch reply {
    case .success(let held):
      showMuted(held, botId: botId)
      return held == muted ? .done : .refused(unconfirmed)
    case .failure(.signedOut):
      showMuted(previous, botId: botId)
      onSignedOut()
      return .dropped
    case .failure(let failure):
      showMuted(previous, botId: botId)
      await read(live: true)
      guard started == generation, !stopped, isCurrent() else { return .dropped }
      if sourceBots.first(where: { $0.id == botId })?.notificationsMuted == muted { return .done }
      if case .muteRefused(let message) = failure { return .refused(message) }
      return .refused(unconfirmed)
    }
  }

  private func showMuted(_ muted: Bool, botId: String) {
    if let index = sourceBots.firstIndex(where: { $0.id == botId }) { sourceBots[index].notificationsMuted = muted }
    if let index = bots.firstIndex(where: { $0.id == botId }) { bots[index].notificationsMuted = muted }
  }

  public func setCallsOn(_ enabled: Bool) async -> ChangeOutcome {
    let unconfirmed = "Botroom could not update phone call settings."
    guard isCurrent(), !stopped else { return .dropped }
    let previous = callsOn
    guard previous != enabled else { return .done }
    callsOn = enabled
    let started = generation
    let reply = await CallsClient(http: client.http).setAccountCalls(enabled, operationId: CommandClient.newOperationId(), at: profile.address, cookie: cookie)
    guard started == generation, !stopped, isCurrent() else { return .dropped }
    switch reply {
    case .success(let saved):
      callsOn = saved
      return .done
    case .failure(.signedOut):
      callsOn = previous
      onSignedOut()
      return .dropped
    case .failure:
      callsOn = previous
      return .refused(unconfirmed)
    }
  }

  public func setCallOnNeedsYou(_ enabled: Bool, botId: String) async -> ChangeOutcome {
    let unconfirmed = "Botroom could not update call settings for this bot."
    guard isCurrent(), !stopped else { return .dropped }
    let previous = sourceBots.first(where: { $0.id == botId })?.callOnNeedsYou ?? false
    guard previous != enabled else { return .done }
    inFlightCalls[botId] = enabled
    showCallOnNeedsYou(enabled, botId: botId)
    let started = generation
    let reply = await CallsClient(http: client.http).setBotCalls(enabled, botId: botId, operationId: CommandClient.newOperationId(), at: profile.address, cookie: cookie)
    inFlightCalls.removeValue(forKey: botId)
    guard started == generation, !stopped, isCurrent() else { return .dropped }
    switch reply {
    case .success(let saved):
      showCallOnNeedsYou(saved, botId: botId)
      return .done
    case .failure(.signedOut):
      showCallOnNeedsYou(previous, botId: botId)
      onSignedOut()
      return .dropped
    case .failure:
      showCallOnNeedsYou(previous, botId: botId)
      return .refused(unconfirmed)
    }
  }

  private func showCallOnNeedsYou(_ enabled: Bool, botId: String) {
    if let index = sourceBots.firstIndex(where: { $0.id == botId }) { sourceBots[index].callOnNeedsYou = enabled }
    if let index = bots.firstIndex(where: { $0.id == botId }) { bots[index].callOnNeedsYou = enabled }
  }

  public func setBotVoice(_ voice: String?, botId: String) async -> ChangeOutcome {
    let unconfirmed = "Botroom could not update the voice for this bot."
    guard isCurrent(), !stopped else { return .dropped }
    let previous = sourceBots.first(where: { $0.id == botId })?.voice
    guard previous != voice else { return .done }
    showBotVoice(voice, botId: botId)
    let started = generation
    let reply = await CallsClient(http: client.http).setBotVoice(voice, botId: botId, operationId: CommandClient.newOperationId(), at: profile.address, cookie: cookie)
    guard started == generation, !stopped, isCurrent() else { return .dropped }
    switch reply {
    case .success(let saved):
      showBotVoice(saved, botId: botId)
      return .done
    case .failure(.signedOut):
      showBotVoice(previous, botId: botId)
      onSignedOut()
      return .dropped
    case .failure:
      showBotVoice(previous, botId: botId)
      return .refused(unconfirmed)
    }
  }

  public func refreshBotCalls(botId: String) async -> Bool {
    guard isCurrent(), !stopped, !sessionEnded else { return false }
    let started = generation
    let result = await CallsClient(http: client.http).listBotCalls(botId: botId, at: profile.address, cookie: cookie)
    guard isCurrent(), !stopped, generation == started, !Task.isCancelled, case .success(let calls) = result else { return false }
    callHistory[botId] = calls
    return true
  }

  public func readCallDetail(callId: String) async -> CallDetail? {
    guard isCurrent(), !stopped, !sessionEnded else { return nil }
    let started = generation
    let result = await CallsClient(http: client.http).readDetail(callId: callId, at: profile.address, cookie: cookie)
    guard isCurrent(), !stopped, generation == started, !Task.isCancelled, case .success(let detail) = result else { return nil }
    return detail
  }

  public func previewBotVoice(_ voice: String?, sample: String, botId: String) async -> ReadAloudAudio? {
    guard isCurrent(), !stopped, let context = accountContext else { return nil }
    return try? await VoiceClient(http: client.http).speak(
      sample,
      address: profile.address,
      cookie: cookie,
      context: context,
      chatId: chatIds[botId],
      voice: voice
    )
  }

  private func showBotVoice(_ voice: String?, botId: String) {
    if let index = sourceBots.firstIndex(where: { $0.id == botId }) { sourceBots[index].voice = voice }
    if let index = bots.firstIndex(where: { $0.id == botId }) { bots[index].voice = voice }
  }

  public func refreshMeetings(botId: String) async -> Bool {
    guard isCurrent(), !stopped, !sessionEnded else { return false }
    let started = generation
    let revision = meetingRevisions[botId]
    let result = await MeetingsClient(http: client.http).list(botId: botId, at: profile.address, cookie: cookie)
    guard isCurrent(), !stopped, !sessionEnded, generation == started, !Task.isCancelled else { return false }
    guard revision == meetingRevisions[botId] else { return await refreshMeetings(botId: botId) }
    guard case .success(let list) = result else { return false }
    meetingHistory[botId] = list
    return true
  }

  private func recordMeeting(_ meeting: Components.Schemas.MeetingRecord, botId: String) {
    guard isCurrent(), !sessionEnded else { return }
    meetingRevisions[botId, default: 0] &+= 1
    meetingHistory[botId]?.removeAll { $0.id == meeting.id }
    meetingHistory[botId, default: []].insert(meeting, at: 0)
  }

  public func submitMeetingTranscript(botId: String, title: String?, transcript: String, durationSec: Int? = nil) async -> Result<Components.Schemas.MeetingRecord, NotificationsFailure> {
    guard isCurrent(), !stopped else { return .failure(.signedOut) }
    let result = await MeetingsClient(http: client.http).create(
      botId: botId,
      title: title,
      transcript: transcript,
      durationSec: durationSec,
      at: profile.address,
      cookie: cookie
    )
    if case .success(let meeting) = result { recordMeeting(meeting, botId: botId) }
    return result
  }

  public func evictInactiveState() {
    let activeChats = Set(conversations.map(\.chatId))
    let activeBots = Set(chatIds.compactMap { activeChats.contains($0.value) ? $0.key : nil })
    cardStores = cardStores.filter { activeChats.contains($0.key) }
    messageInteractions = messageInteractions.filter { activeChats.contains($0.key) }
    replySaves = replySaves.filter { activeChats.contains($0.key) }
    threadComposers = threadComposers.filter { activeChats.contains($0.key) }
    conversationContexts = conversationContexts.filter { activeBots.contains($0.key) }
    meetingHistory = meetingHistory.filter { activeBots.contains($0.key) }
    callHistory = callHistory.filter { activeBots.contains($0.key) }
  }

  public func sendQuickMessage(
    botId: String,
    text: String,
    attachments: [(id: String, source: AttachmentSource)] = [],
    operationId: String = CommandClient.newOperationId()
  ) async -> String? {
    guard isCurrent(), !stopped else { return nil }
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty || !attachments.isEmpty, attachments.count <= AttachmentLimits.count else { return nil }
    let targetChatId: String
    if let existing = chatIds[botId] {
      targetChatId = existing
    } else if case .opened(let opened) = await commands.openDesk(profile.address, cookie: cookie, botId: botId) {
      chatIds[botId] = opened
      targetChatId = opened
    } else {
      return nil
    }
    var uploadedIds: [String] = []
    var firstFileName: String?
    if !attachments.isEmpty {
      let uploader = AttachmentClient(http: client.http)
      for item in attachments {
        guard isCurrent(), !stopped else { return nil }
        let opId = item.id
        guard case .success(let prepared) = await DraftAttachments.prepare(item.source),
              isCurrent(), !stopped else { return nil }
        let draft = DraftAttachment(
          id: opId,
          attachmentId: opId,
          prepared: prepared,
          state: .uploading
        )
        if case .stored = await uploader.upload(profile.address, cookie: cookie, chatId: targetChatId, attachment: draft, data: prepared.data) {
          if uploadedIds.isEmpty { firstFileName = prepared.name }
          uploadedIds.append(opId)
        } else {
          return nil
        }
      }
    }
    guard isCurrent(), !stopped else { return nil }
    let bodyText = trimmed.isEmpty ? "Shared \(firstFileName ?? "attachment")" : trimmed
    let body = CommandClient.submitBody(operationId: operationId, text: bodyText, attachmentIds: uploadedIds)
    switch await commands.submit(profile.address, cookie: cookie, chatId: targetChatId, body: body) {
    case .accepted:
      conversations.first { $0.chatId == targetChatId }?.followTail(immediate: true)
      scheduleRead()
      return targetChatId
    case .signedOut:
      onSignedOut()
      return nil
    default:
      return nil
    }
  }

  public enum WatchVoiceTranscriptionFailure: Error, Equatable, Sendable {
    case empty
    case signedOut
    case failed(String, keep: Bool)
  }

  public func transcribeWatchVoiceTurn(
    botId: String,
    audio: Data,
    durationSec: Int
  ) async -> Result<String, WatchVoiceTranscriptionFailure> {
    guard isCurrent(), !stopped, let context = accountContext else {
      return .failure(.failed("Can’t reach Botroom.", keep: true))
    }
    let clip = DictationClip(data: audio, milliseconds: Double(max(durationSec, 1)) * 1000)
    switch await VoiceClient(http: client.http).transcribe(
      clip,
      address: profile.address,
      cookie: cookie,
      context: context,
      chatId: chatIds[botId]
    ) {
    case .words(let raw):
      let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      return trimmed.isEmpty ? .failure(.empty) : .success(trimmed)
    case .signedOut:
      onSignedOut()
      return .failure(.signedOut)
    case .failed(let notice):
      return .failure(.failed(notice.message, keep: notice.keep))
    }
  }

  public func submitMeetingAudio(botId: String, title: String?, durationSec: Int, audio: Data) async -> Result<Components.Schemas.MeetingRecord, NotificationsFailure> {
    guard isCurrent(), !stopped, let context = accountContext else { return .failure(.unavailable) }
    let result = await MeetingsClient(http: client.http).uploadAudio(
      botId: botId,
      title: title,
      durationSec: durationSec,
      audio: audio,
      at: profile.address,
      cookie: cookie,
      context: context
    )
    if case .success(let meeting) = result { recordMeeting(meeting, botId: botId) }
    return result
  }

  public func deleteMeeting(id: String, botId: String) async -> Bool {
    guard isCurrent(), !stopped else { return false }
    if case .success(let deleted) = await MeetingsClient(http: client.http).delete(meetingId: id, at: profile.address, cookie: cookie) {
      if deleted, isCurrent(), !sessionEnded {
        meetingRevisions[botId, default: 0] &+= 1
        meetingHistory[botId]?.removeAll { $0.id == id }
      }
      return deleted
    }
    return false
  }

  public func loadPeople(query: String? = nil) async -> [Components.Schemas.PersonCard]? {
    guard isCurrent(), !stopped, !sessionEnded else { return nil }
    let started = generation
    let revision = peopleRevision
    let result = await PeopleClient(http: client.http).list(query: query, at: profile.address, cookie: cookie)
    guard isCurrent(), !stopped, generation == started, !Task.isCancelled, revision == peopleRevision,
          case .success(let list) = result else { return nil }
    if query == nil { peopleDirectory = list }
    return list
  }

  public func savePerson(
    id: String? = nil,
    displayName: String,
    aliases: [String]?,
    relationship: String?,
    notes: String?
  ) async -> ChangeOutcome {
    guard isCurrent(), !stopped else { return .dropped }
    let result = await PeopleClient(http: client.http).upsert(
      id: id,
      displayName: displayName,
      aliases: aliases,
      relationship: relationship,
      notes: notes,
      at: profile.address,
      cookie: cookie
    )
    if result == .done { peopleRevision &+= 1; peopleDirectory = nil }
    return result
  }

  public func mergePerson(sourceId: String, targetId: String) async -> ChangeOutcome {
    guard isCurrent(), !stopped else { return .dropped }
    let result = await PeopleClient(http: client.http).merge(sourceId: sourceId, targetId: targetId, at: profile.address, cookie: cookie)
    if result == .done { peopleRevision &+= 1; peopleDirectory = nil }
    return result
  }

  public func deletePerson(id: String) async -> Bool {
    guard isCurrent(), !stopped else { return false }
    if case .success(let deleted) = await PeopleClient(http: client.http).delete(personId: id, at: profile.address, cookie: cookie) {
      if deleted { peopleRevision &+= 1; peopleDirectory?.removeAll { $0.id == id } }
      return deleted
    }
    return false
  }

  public func loadOutboundPhoneSettings() async -> Components.Schemas.OutboundPhoneSettings? {
    guard isCurrent(), !stopped else { return nil }
    if case .success(let settings) = await OutboundPhoneClient(http: client.http).readSettings(at: profile.address, cookie: cookie) {
      return settings
    }
    return nil
  }

  public func updateOutboundPhoneSettings(
    provider: String? = nil,
    transferNumber: String? = nil,
    disclosurePrefix: String? = nil,
    phoneNumber: String? = nil,
    phoneNumberId: String? = nil,
    voiceId: String? = nil
  ) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    guard isCurrent(), !stopped else { return .failure(.unavailable) }
    return await OutboundPhoneClient(http: client.http).updateSettings(
      provider: provider,
      transferNumber: transferNumber,
      disclosurePrefix: disclosurePrefix,
      phoneNumber: phoneNumber,
      phoneNumberId: phoneNumberId,
      voiceId: voiceId,
      at: profile.address,
      cookie: cookie
    )
  }

  public func loadOutboundPhoneNumbers() async -> [Components.Schemas.OutboundPhoneNumber]? {
    guard isCurrent(), !stopped else { return nil }
    if case .success(let list) = await OutboundPhoneClient(http: client.http).listPhoneNumbers(at: profile.address, cookie: cookie) {
      return list
    }
    return nil
  }

  public func controlOutboundCall(
    id: String,
    action: String,
    message: String? = nil
  ) async -> Result<Components.Schemas.OutboundCallControlled, NotificationsFailure> {
    guard isCurrent(), !stopped else { return .failure(.unavailable) }
    return await OutboundPhoneClient(http: client.http).controlCall(
      callId: id,
      action: action,
      message: message,
      at: profile.address,
      cookie: cookie
    )
  }

  public func outboundCallListenRequest(id: String) -> URLRequest? {
    guard isCurrent(), !stopped else { return nil }
    return OutboundPhoneClient.listenRequest(callId: id, address: profile.address, cookie: cookie)
  }

  public func setOutboundPhoneKey(
    provider: String? = nil,
    apiKey: String
  ) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    guard isCurrent(), !stopped else { return .failure(.unavailable) }
    return await OutboundPhoneClient(http: client.http).setApiKey(
      provider: provider,
      apiKey: apiKey,
      at: profile.address,
      cookie: cookie
    )
  }

  public func removeOutboundPhoneKey(
    provider: String? = nil
  ) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    guard isCurrent(), !stopped else { return .failure(.unavailable) }
    return await OutboundPhoneClient(http: client.http).removeApiKey(
      provider: provider,
      at: profile.address,
      cookie: cookie
    )
  }

  public func startAgentPhoneSignUp(email: String) async -> Result<Components.Schemas.AgentPhoneSignUpReceipt, NotificationsFailure> {
    guard isCurrent(), !stopped else { return .failure(.unavailable) }
    return await OutboundPhoneClient(http: client.http).signUpAgentPhone(
      email: email,
      at: profile.address,
      cookie: cookie
    )
  }

  public func verifyAgentPhoneSignUp(verificationId: String, otpCode: String) async -> Result<Components.Schemas.OutboundPhoneSettings, NotificationsFailure> {
    guard isCurrent(), !stopped else { return .failure(.unavailable) }
    return await OutboundPhoneClient(http: client.http).verifyAgentPhone(
      verificationId: verificationId,
      otpCode: otpCode,
      at: profile.address,
      cookie: cookie
    )
  }

  public func loadOutboundCalls(botId: String? = nil) async -> [Components.Schemas.OutboundCallRecord]? {
    guard isCurrent(), !stopped else { return nil }
    if case .success(let list) = await OutboundPhoneClient(http: client.http).listCalls(botId: botId, at: profile.address, cookie: cookie) {
      return list
    }
    return nil
  }

  public func refreshOutboundCall(id: String) async -> Components.Schemas.OutboundCallRecord? {
    guard isCurrent(), !stopped else { return nil }
    if case .success(let updated) = await OutboundPhoneClient(http: client.http).refreshCall(callId: id, at: profile.address, cookie: cookie) {
      return updated
    }
    return nil
  }
}

public struct RosterCache: Sendable {
  private let base: URL

  public init(base: URL? = nil) {
    self.base = base ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "Botroom/accounts", directoryHint: .isDirectory)
  }

  struct Stored: Codable {
    struct Bot: Codable {
      let id: String; let name: String; let face: FaceRecord?; let activity: BotActivity?; var preview: String? = nil; var roster: RosterPlacement? = nil
      var groupOnly: Bool? = nil
    }
    let bots: [Bot]
    var v: Int? = nil
    var chatIds: [String: String]? = nil
    var timeZone: String? = nil
    var nerdView: Bool? = nil
  }
  struct Snapshot { let bots: [RosterBot]; let chatIds: [String: String]; let timeZone: TimeZone?; let nerdView: Bool? }

  public func load(partition: String) -> [RosterBot]? { loadSnapshot(partition: partition)?.bots }

  func loadSnapshot(partition: String) -> Snapshot? {
    guard let data = try? Data(contentsOf: file(partition)), let stored = try? JSONDecoder().decode(Stored.self, from: data) else { return nil }
    let bots = stored.bots.map { bot in
      let activity = bot.activity.map { activity in
        stored.v == 2 ? activity : BotActivity(state: activity.state, label: activity.label,
          needsYou: activity.needsYou, needsYouCount: activity.needsYouCount, chatId: activity.chatId,
          target: activity.target, summary: activity.summary)
      }
      var result = RosterBot(id: bot.id, name: bot.name, face: bot.face, activity: activity)
      result.preview = bot.preview
      result.roster = bot.roster
      result.groupOnly = bot.groupOnly == true
      return result
    }
    return Snapshot(bots: bots, chatIds: stored.chatIds ?? [:], timeZone: stored.timeZone.flatMap(TimeZone.init(identifier:)), nerdView: stored.nerdView)
  }

  @discardableResult
  public func save(_ bots: [RosterBot], partition: String, chatIds: [String: String] = [:], timeZone: TimeZone? = nil, nerdView: Bool? = nil) -> Bool {
    let stored = Stored(bots: bots.map { .init(id: $0.id, name: $0.name, face: $0.face, activity: $0.activity, preview: $0.preview, roster: $0.roster, groupOnly: $0.groupOnly ? true : nil) },
                        v: 2, chatIds: chatIds, timeZone: timeZone?.identifier, nerdView: nerdView)
    do {
      let folder = file(partition).deletingLastPathComponent()
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      var directory = folder
      try directory.setResourceValues(values)
      let encoder = JSONEncoder()
      encoder.dateEncodingStrategy = .millisecondsSince1970
      try encoder.encode(stored).write(to: file(partition), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch { return false }
  }

  public func wipeTranscripts(partition: String) {
    transcripts(partition: partition).wipe()
    groups(partition: partition).wipe()
  }

  func groups(partition: String) -> GroupCache {
    GroupCache(directory: file(partition).deletingLastPathComponent().appending(path: "group-history", directoryHint: .isDirectory))
  }

  func transcripts(partition: String) -> TranscriptCache {
    TranscriptCache(directory: file(partition).deletingLastPathComponent().appending(path: "conversations", directoryHint: .isDirectory))
  }

  public func wipe(partition: String) {
    try? FileManager.default.removeItem(at: base.appending(path: partition, directoryHint: .isDirectory))
  }

  public func wipeRoster(partition: String) {
    try? FileManager.default.removeItem(at: file(partition))
    wipeTranscripts(partition: partition)
  }

  private func file(_ partition: String) -> URL { base.appending(path: "\(partition)/roster.json") }
}
