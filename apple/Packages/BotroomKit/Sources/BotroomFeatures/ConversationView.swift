import BotroomCore
import BotroomDesign
import BotroomFaces
import os
import SwiftUI

struct ConversationView<Composer: View>: View {
  let bot: RosterBot
  let room: RoomStore
  let account: AccountStore?
  @ViewBuilder var composerSlot: () -> Composer
  @State private var details: RunDetailsSelection?
  @State private var modelExplanationPresented = false
  @State private var computerSheet: ComputerSheet?
  @State private var computerBarHidden = false
  @State private var peekingChat = false
  #if os(macOS)
  @AppStorage(BotPanel.openKey) private var profilePresented = false
  #else
  @State private var profilePresented = false
  #endif
  @State private var receiptVisibilityRevision = 0
  @State private var ownPlayer = MessageReadAloud()
  @Environment(MessageReadAloud.self) private var sharedPlayer: MessageReadAloud?
  @Environment(PanelRequests.self) private var panels: PanelRequests?
  @Environment(SettingsRoute.self) private var settingsRoute: SettingsRoute?
  @Environment(\.findInBot) private var findInBot
  @State private var desk = MessageActionDesk()
  @State private var profileRoute = ProfileRoute()
  #if os(macOS)
  @Environment(\.hostedProfileRoute) private var hostedProfileRoute
  #endif
  @State private var outputs = OutputDesk()
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.conversationCovered) private var covered
  @Environment(NotificationCoordinator.self) private var notifications: NotificationCoordinator?
  @Environment(CallCoordinator.self) private var envCalls: CallCoordinator?
  @Environment(\.calendar) private var calendar
  @Environment(\.locale) private var locale
  @Environment(\.openURL) private var openURL

  private var workspaceCalendar: Calendar {
    var result = calendar
    result.locale = locale
    if let zone = room.timeZone { result.timeZone = zone }
    return result
  }

  private var composer: ComposerStore { room.composer(forBot: bot.id) }
  private struct ContextKey: Hashable {
    let botId: String
    let chatId: String?
    let streaming: Bool
    let revision: Int
    let room: ObjectIdentifier
  }
  private var contextKey: ContextKey {
    ContextKey(botId: bot.id, chatId: room.chatIds[bot.id], streaming: room.isStreaming,
               revision: room.conversationContextRevision, room: ObjectIdentifier(room))
  }
  private var working: Bool {
    composer.awaitingReply || (StatusLine.performing.contains(bot.activity?.state ?? "") && (bot.activity?.chatId == nil || bot.activity?.chatId == room.chatIds[bot.id]))
  }

  private var player: MessageReadAloud { sharedPlayer ?? ownPlayer }
  private var voiceMode: VoiceModeStore { room.voicePreferences.voiceMode }
  private var voiceKey: String { "bot:\(bot.id)" }

  private var voiceTarget: VoiceModeTarget {
    let botId = bot.id
    return .conversation(bot: bot, room: room, composer: composer, working: { [room, composer] in
      let activity = room.bots.first { $0.id == botId }?.activity
      return composer.awaitingReply || (StatusLine.performing.contains(activity?.state ?? "") && (activity?.chatId == nil || activity?.chatId == room.chatIds[botId]))
    }, player: player)
  }

  private var voiceFeed: VoiceFeed {
    let window = room.conversation(forBot: bot.id)?.window
    let last = window?.messages.last
    return VoiceFeed(count: window?.messages.count ?? 0, last: last?.id, length: last?.text.utf16.count ?? 0, live: window?.liveText,
                     busy: working, typing: !composer.trimmedIsEmpty)
  }

  private var activeCalls: CallCoordinator? { envCalls ?? CallCoordinator.installed }
  private var isCallActiveForThisBot: Bool { activeCalls?.isCallActive == true && activeCalls?.activeBotId == bot.id }
  private var inFullScreenCall: Bool { isCallActiveForThisBot && !peekingChat }

  private var headerVoice: VoicePose? {
    !isCallActiveForThisBot && voiceMode.isOn(voiceKey) ? VoiceModeWords(state: voiceMode.state, title: bot.name).pose : nil
  }

  private func reader(_ chatId: String) -> ReplyReader {
    ReplyReader(state: { player.replyState(speechId($0, chatId)) },
                toggle: { player.toggle(speechId($0, chatId), markdown: $0.text, title: bot.name, room: room, chatId: chatId) },
                blocked: { voiceMode.active })
  }

  private func speechId(_ message: TranscriptMessage, _ chatId: String) -> String { "\(chatId)|\(message.id)" }

  private var actions: MessageActionContext? {
    guard let chatId = room.chatIds[bot.id], let conversation = room.conversation(forBot: bot.id) else { return nil }
    return MessageActionContext(bot: bot, chatId: chatId, room: room, conversation: conversation, composer: composer, working: working, desk: desk)
  }

  private var headerBot: RosterBot {
    guard composer.awaitingReply, (bot.activity?.state ?? "idle") == "idle" else { return bot }
    var thinking = bot
    thinking.activity = BotActivity(state: "thinking", label: Copy.thinking, chatId: room.chatIds[bot.id])
    return thinking
  }

  private var activeProfileRoute: ProfileRoute {
    #if os(macOS)
    hostedProfileRoute ?? profileRoute
    #else
    profileRoute
    #endif
  }

  private var profileCovers: Bool {
    #if os(macOS)
    false
    #else
    profilePresented
    #endif
  }

  var body: some View {
    let actions = actions
    Group {
      if inFullScreenCall, let activeCalls {
        LiveCallScreen(calls: activeCalls, store: voiceMode, bot: bot)
      } else if let chatId = room.chatIds[bot.id], let conversation = room.conversation(forBot: bot.id) {
        TranscriptList(conversation: conversation, bot: bot, live: room.isStreaming, calendar: workspaceCalendar, composer: composer,
                       receiptsAllowed: scenePhase == .active && !covered && details == nil && !modelExplanationPresented && !desk.covered && outputs.opened == nil && !profileCovers, receiptVisibilityRevision: receiptVisibilityRevision,
                       interactions: room.interactions(chatId: chatId), interactionRevision: room.messageInteractionRevision,
                       reader: reader(chatId), find: findInBot.map { find in { find.run(bot.id) } },
                       working: working, retryReply: { message in
                         Task { await composer.replyRetry.retry(message); await room.read() }
                       }, showDetails: { details = RunDetailsSelection(id: $0.runId ?? "", model: $0.model) },
                       cards: CardContext(store: room.cards(chatId: chatId), bot: bot, address: room.profile.address, zone: room.timeZone ?? .current, chatId: chatId,
                                          appleHealth: room.services.appleHealth,
                                          openAboutYou: settingsRoute.map { route in { route.place = .about } },
                                          openSettings: settingsRoute.map { route in { place in route.place = place } },
                                          openPanel: { link in
                                            guard let tab = ProfileTab.parse(link.tab) else { return }
                                            let target = link.botId ?? bot.id
                                            if target == bot.id {
                                              activeProfileRoute.tab = tab
                                              profilePresented = true
                                            } else if let url = link.url(at: room.profile.address) {
                                              openURL(url)
                                            }
                                          }),
                       actions: actions,
                       stopNotice: working ? nil : room.conversationContext(forBot: bot.id)?.stopNotice,
                       doctor: DoctorLineAccess.make(room: room, botId: bot.id, latestFailure: conversation.window?.messages.last { $0.speaker == .bot && $0.output == nil }.flatMap { $0.failure == nil ? nil : $0.id }),
                       openRequests: {
                         activeProfileRoute.tab = .work
                         profilePresented = true
                       },
                       room: room)
          .environment(\.messageImageAccess, MessageImageAccess(room: room))
          .environment(\.outputOpener, OutputOpener(chatId: chatId, owner: ObjectIdentifier(outputs)) { outputs.opened = $0 })
          .safeAreaInset(edge: .top, spacing: 0) {
            ConversationTopInset(
              preview: conversation.arrivalPreview,
              cacheFailed: room.cacheWriteFailed || conversation.cacheWriteFailed
            )
          }
          .id(chatId)
      } else {
        if composer.outgoing.isEmpty {
          EmptyConversation(bot: bot)
        } else {
          VStack {
            Spacer()
            ForEach(composer.outgoing) { message in
              PersonBubble(text: message.text, bot: bot, attachments: message.attachments.map(\.message))
                .environment(\.messageAttachmentAccess, MessageAttachmentAccess(composer: composer)).opacity(0.86)
              if message.slow { Text(Copy.sending).font(Typography.caption).foregroundStyle(Palette.muted) }
            }
          }.padding(16)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Palette.background)
    .environment(\.conversationStarterAccess, ConversationStarterAccess(room: room, composer: composer))
    #if os(iOS)
    .safeAreaInset(edge: .top, spacing: 0) {
      if let account { ConnectionLine(store: account, room: room) }
    }
    #endif
    .safeAreaInset(edge: .bottom, spacing: 0) {
      bottomChrome
    }
    .scrollEdgeEffectStyle(.soft, for: .bottom)
    .modifier(ConversationActivityFeedback(bot: bot, live: room.isStreaming, epoch: room.activityEpoch))
    .modifier(VoiceModeVisit(store: voiceMode, target: voiceTarget, feed: voiceFeed, player: player))
    .userActivity("xyz.planetaryescape.Botroom.conversation", isActive: !covered) { activity in
      activity.title = "Chat with \(bot.name)"
      activity.isEligibleForHandoff = true
      var info: [String: String] = ["botId": bot.id]
      if let chatId = room.chatIds[bot.id] {
        info["chatId"] = chatId
      }
      activity.userInfo = info
    }
    .dropDestination(for: URL.self) { urls, _ in
      handleDroppedURLs(urls)
    }
    .task(id: bot.id) { await composer.recover() }
    .task(id: room.chatIds[bot.id]) { if let chatId = room.chatIds[bot.id] { await room.cards(chatId: chatId).refresh() } }
    .task(id: contextKey) { await room.readConversationContext(botId: bot.id) }
    .onChange(of: composer.acceptedSendCount) { notifications?.noteSend() }
    .onChange(of: bot.id) { old, _ in room.composer(forBot: old).flushDraft(); desk.clear(); outputs.opened = nil; computerBarHidden = false }
    .onChange(of: room.botComputers[bot.id]) { old, now in if BotComputerStatus.showsBarAgain(from: old, to: now) { computerBarHidden = false } }
    .onChange(of: scenePhase) { _, phase in if phase != .active { composer.flushDraft() } }
    .onDisappear { ownPlayer.stop() }
    .onChange(of: isCallActiveForThisBot) { _, active in if !active { peekingChat = false } }
    .modifier(AutoReadReplies(conversation: room.chatIds[bot.id] == nil ? nil : room.conversation(forBot: bot.id), enabled: room.voicePreferences.value?.autoRead == true && !voiceMode.active && activeCalls?.isCallActive != true) { reply in
      if let chatId = room.chatIds[bot.id] { player.play(speechId(reply, chatId), markdown: reply.text, title: bot.name, room: room, chatId: chatId) }
    })
    .onChange(of: panels?.pending, initial: true) { _, request in
      guard let request, request.botId == bot.id else { return }
      panels?.pending = nil
      activeProfileRoute.tab = request.tab
      profilePresented = true
    }
    .modifier(ConversationModelSheet(bot: bot, room: room, isPresented: $modelExplanationPresented) { ref in
      if ref == nil {
        let text = "Using \(bot.name)’s default model"
        let canUndo = room.chatIds[bot.id].map { room.models.undo?.target == .chat($0) } ?? false
        desk.notice = MessageActionNotice(text: text, undoModel: canUndo)
        AccessibilityNotification.Announcement(text).post()
      }
    })
    .modifier(MessageActionSheets(context: actions, desk: desk))
    .opensOutputs(outputs, bot: bot, room: room)
    .onChange(of: outputs.opened) { _, now in if now == nil { receiptVisibilityRevision &+= 1 } }
    .onChange(of: desk.opening) { _, tab in
      guard let tab else { return }
      desk.opening = nil
      activeProfileRoute.tab = tab
      profilePresented = true
    }
    .onChange(of: desk.covered) { _, covered in if !covered { receiptVisibilityRevision &+= 1 } }
    .sheet(item: $details, onDismiss: { receiptVisibilityRevision &+= 1 }) { selection in RunDetailsView(runId: selection.id, model: selection.model, room: room, bot: bot) }
    .computerSheets($computerSheet, name: headerBot.name, store: room.botProfiles.computer(forBot: bot.id), address: room.profile.address)
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    #if os(iOS)
    .navigationTitle(inFullScreenCall ? "" : bot.name)
    #else
    .navigationTitle("")
    #endif
    .toolbar {
      if !inFullScreenCall {
        ToolbarItem(placement: .principal) { FacePill(bot: headerBot, voice: headerVoice) { activeProfileRoute.tab = .details; profilePresented = true } }
      }
      #if os(iOS)
      ToolbarItemGroup(placement: .primaryAction) {
        if inFullScreenCall {
          Button("Chat") {
            Haptics.play(.tap)
            peekingChat = true
          }
          .accessibilityLabel("Show chat")
          .accessibilityIdentifier("call.screen.chat")
        } else {
          if let activeCalls, !isCallActiveForThisBot {
            ConversationCallButton(bot: headerBot, room: room, calls: activeCalls)
          }
          if let findInBot {
            Button {
              Haptics.play(.tap)
              findInBot.run(bot.id)
            } label: {
              Image(systemName: "magnifyingglass")
            }
            .accessibilityLabel(SearchWords.find(in: bot.name))
            .accessibilityIdentifier("conversation.find")
          }
        }
      }
      #else
      if inFullScreenCall {
        ToolbarItem(placement: .primaryAction) {
          Button("Chat") {
            Haptics.play(.tap)
            peekingChat = true
          }
          .accessibilityLabel("Show chat")
          .accessibilityIdentifier("call.screen.chat")
        }
      }
      #endif
    }
    .modifier(BotProfilePresentation(bot: headerBot, room: room, route: activeProfileRoute, isPresented: $profilePresented))
    .modifier(OpensWaiting(bot: bot, room: room))
    #if os(macOS)
    .voiceModeCommand(voiceMode, key: voiceKey, dictation: room.voicePreferences.dictation)
    #endif
  }

  private func handleDroppedURLs(_ urls: [URL]) -> Bool {
    let fileURLs = urls.filter(\.isFileURL)
    guard !fileURLs.isEmpty else { return false }
    let sources = fileURLs.map(PickedSource.file)
    Task { await composer.attachments.add(sources: sources) }
    return true
  }

  @ViewBuilder private var bottomChrome: some View {
    if !inFullScreenCall {
    GlassEffectContainer(spacing: 10) {
      VStack(spacing: 0) {
        if let activeCalls {
          ActiveCallBanner(calls: activeCalls, room: room, openBot: { botId in
            if botId == bot.id {
              peekingChat = false
            } else if let chatId = activeCalls.activeChatId ?? room.chatIds[botId] {
              notifications?.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
            } else {
              notifications?.pendingLink = .bot(botId: botId)
            }
          }, hiddenForBotId: isCallActiveForThisBot ? nil : bot.id)
          if let error = activeCalls.lastError {
            NoticeBar(words: error) { activeCalls.dismissError() }
              .padding(.horizontal, 16).padding(.bottom, 8)
              .frame(maxWidth: ConversationAppearance.width)
              .frame(maxWidth: .infinity)
          }
          if !activeCalls.isCallActive, let summary = activeCalls.lastEndedCall, summary.botId == bot.id {
            CallEndedSummaryCard(
              summary: summary,
              onCallAgain: {
                Task {
                  _ = await activeCalls.startOutgoingCall(botId: bot.id, botName: bot.name, chatId: room.chatIds[bot.id])
                }
              },
              onDismiss: { activeCalls.dismissLastEndedCall() }
            )
            .padding(.horizontal, 16).padding(.bottom, 8)
            .frame(maxWidth: ConversationAppearance.width)
            .frame(maxWidth: .infinity)
          }
        }
        MessagePlaybackBar(player: player)
        if let actions { MessageActionNoticeBar(context: actions) }
        if let computer = room.botComputers[bot.id], computer.isActive, !computerBarHidden {
          ConversationComputerBar(
            bot: headerBot,
            status: computer,
            store: room.botProfiles.computer(forBot: bot.id),
            hidden: $computerBarHidden,
            openLive: { computerSheet = .live(headerBot) },
            onChanged: { Task { await room.read() } }
          )
        }
        if room.chatIds[bot.id] == nil && composer.awaitingReply {
          HStack(spacing: 10) {
            StatusLineFace(bot: headerBot, activity: BotActivity(state: "thinking"), words: Copy.thinking, performing: true, live: room.isStreaming)
            Text(Copy.thinking).font(Typography.caption).foregroundStyle(Palette.muted)
          }
          .padding(.horizontal, 16).padding(.bottom, 8)
          .frame(maxWidth: ConversationAppearance.width, alignment: .leading)
          .frame(maxWidth: .infinity)
        }
        if let notifications, notifications.showsPriming {
          NotificationPrimingCard(notifications: notifications)
            .padding(.horizontal, 16).padding(.bottom, 8)
            .frame(maxWidth: ConversationAppearance.width)
            .frame(maxWidth: .infinity)
        }
        ComposerView(composer: composer, bot: bot, connected: room.connection == .live && room.hasFreshSnapshot, working: working,
                     modelOverride: room.conversationContext(forBot: bot.id)?.modelOverride, modelExplanationPresented: $modelExplanationPresented, room: room)
        composerSlot()
      }
    }
    .fixedSize(horizontal: false, vertical: true)
    .background { ConversationComposerBackground() }
    }
  }
}

extension ConversationView where Composer == EmptyView {
  init(bot: RosterBot, room: RoomStore, account: AccountStore? = nil) {
    self.init(bot: bot, room: room, account: account) { EmptyView() }
  }
}

struct FacePill: View {
  let bot: RosterBot
  var voice: VoicePose? = nil
  var open: () -> Void = {}
  var body: some View {
    Button {
      Haptics.play(.tap)
      open()
    } label: {
      HStack(spacing: 8) {
        RosterFace(bot: bot, size: 28, voice: voice)
        Text(bot.name)
          .font(ConversationAppearance.header)
          .foregroundStyle(Palette.foreground)
          .lineLimit(1)
        Image(systemName: "chevron.right")
          .font(.system(size: 10, weight: .semibold))
          .foregroundStyle(Palette.muted.opacity(0.65))
          .accessibilityHidden(true)
      }
      #if os(macOS)
      .padding(.horizontal, 10)
      .frame(minHeight: 34)
      #else
      .padding(.horizontal, 12)
      .frame(minHeight: 38)
      .modifier(FacePillMaterial())
      .frame(minHeight: 44)
      #endif
      .contentShape(Rectangle())
    }
    .buttonStyle(TactilePressStyle(scale: 0.96, pressedOpacity: 0.9, hoverCornerRadius: 16))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(bot.name))
    .accessibilityHint("Opens the bot’s profile")
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("conversation.header")
  }
}

struct TranscriptList: View {
  let conversation: ConversationStore
  let bot: RosterBot
  let live: Bool
  var calendar: Calendar = .current
  var composer: ComposerStore? = nil
  var receiptsAllowed = true
  var receiptVisibilityRevision = 0
  @State private var receiptViewport = ConversationReceiptViewport()
  private struct EmojiTarget: Identifiable { let id: MessageReference }
  @State private var emojiTarget: EmojiTarget?
  @State private var unreadFailureHidden = false
  var interactions: MessageInteractionStore? = nil
  var interactionRevision = 0
  var reader: ReplyReader? = nil
  var find: (() -> Void)? = nil
  var working = false
  var retryReply: (TranscriptMessage) -> Void = { _ in }
  var showDetails: (TranscriptMessage) -> Void = { _ in }
  var cards: CardContext? = nil
  var actions: MessageActionContext? = nil
  var stopNotice: StopNotice? = nil
  var doctor: DoctorLineAccess? = nil
  var openRequests: (() -> Void)? = nil
  var room: RoomStore? = nil
  @State private var position = ScrollPosition(idType: String.self)
  #if os(macOS)
  @State private var renderedWindow: TranscriptWindow?
  @State private var placement = MacTranscriptPosition()
  @State private var scrollPhase: ScrollPhase = .idle
  @State private var layout = 0
  #endif
  @State private var visit = UUID()
  @State private var followingBottom = true
  @State private var farFromBottom = false
  #if os(macOS)
  @State private var endHold: UUID?
  @State private var latestPlace: ScrollPlace?
  @State private var visibilityCheck: UUID?
  #endif
  @State private var newBelow = false
  @ReducedMotion private var reduceMotion
  #if DEBUG
  @Environment(\.transcriptScrollProbe) private var scrollProbe
  #endif

  private var thinkingBot: RosterBot {
    var next = bot
    next.activity = BotActivity(state: "thinking", label: Copy.thinking, chatId: conversation.chatId)
    return next
  }

  #if os(macOS)
  private var startsAtTheNewestEnd: Bool {
    retainedReadingAnchor == nil && conversation.revealedMessage == nil && !conversation.landsOnTarget
  }

  private func layOutAgain() {
    layout &+= 1
    placement.clearRows()
  }
  #endif

  private var retainedReadingAnchor: String? {
    guard let id = conversation.readingAnchor,
          conversation.window?.messages.contains(where: { $0.id == id }) == true
            || cards?.store.cards.contains(where: { "card-\($0.id)" == id }) == true
            || cards?.store.records.record(String(id.dropFirst("card-".count))) != nil else { return nil }
    return id
  }

  var body: some View {
    #if os(macOS)
    let shown = renderedWindow ?? conversation.window
    #else
    let shown = conversation.window
    #endif
    let rows = TranscriptRow.rows(shown?.messages ?? [], calendar: calendar, workFacts: shown?.workFacts ?? [], cards: cardSlots(shown))
    Group {
    #if os(iOS)
    IOSConversationTranscript(conversation: conversation, bot: bot, live: live, composer: composer,
                              reply: composer == nil ? nil : { reply(to: $0, haptic: .detent) }, working: working, rows: rows, calendar: calendar,
                              availability: actions?.availability, acknowledgement: liveAcknowledgement, rowContent: { AnyView(transcriptRow($0)) },
                              visibilityChanged: { receiptViewport.schedule() },
                              scrollVisibility: { event in
                                switch event {
                                case .began: receiptViewport.sample(force: true)
                                case .moved: receiptViewport.sample()
                                case .ended: receiptViewport.flush()
                                }
                              },
                              outgoingContent: { AnyView(outgoingRow($0)) }, stopNotice: stopNotice, doctor: doctor?.state, statusContent: { AnyView(statusRow) })
      .task(id: interactionReadKey) { await readInteractions() }
      .safeAreaInset(edge: .bottom, spacing: 0) { interactionNotice }
    #else
    ScrollView {
      LazyVStack(spacing: 10) {
        if (renderedWindow ?? conversation.window)?.hasEarlier == true {
          LoadEarlierRow(loading: conversation.loadingEarlier) { Task { await loadEarlier() } }
            .id("earlier")
        }
        ForEach(rows) { row in
          transcriptRow(row)
            .modifier(TranscriptRowPlace { frame, owner in
              switch row {
              case .message, .card: break
              case .day, .work: return
              }
              placement.report(row.id, frame: frame, owner: owner)
              updateReadingPosition()
            } forget: { placement.forget(row.id, owner: $0) })
            #if DEBUG
            .macScrollRow(probe: scrollProbe, id: row.id)
            #endif
            .id(row.id)
        }
        if let live = conversation.window?.liveText {
          BotBubble(text: live).id("live")
        }
        if let stopNotice { StopNoticeRow(bot: bot, text: stopNotice.text).id("stop-notice") }
        if let composer {
          ForEach(composer.outgoing) { message in
            outgoingRow(message)
            .id(message.id)
          }
        }
        statusRow
        Color.clear.frame(height: 1).id("bottom")
      }
      .scrollTargetLayout()
      .padding(.horizontal, ConversationAppearance.gutter)
      .padding(.vertical, 12)
      .frame(maxWidth: ConversationAppearance.width)
      .frame(maxWidth: .infinity)
      .onGeometryChange(for: CGFloat.self) { content in
        guard let viewport = content.bounds(of: .scrollView), viewport.height > 0 else { return 0 }
        return (content.size.height - viewport.maxY) / viewport.height
      } action: { screensBelow in
        let far = screensBelow > 1
        if farFromBottom != far { farFromBottom = far }
      }
    }
    .id(layout)
    .scrollPosition($position, anchor: .top)
    .defaultScrollAnchor(startsAtTheNewestEnd ? .bottom : .top, for: .initialOffset)
    .defaultScrollAnchor(followingBottom ? .bottom : nil, for: .sizeChanges)
    .defaultScrollAnchor(.bottom, for: .alignment)
    .scrollDismissesKeyboard(.interactively)
    #if DEBUG
    .macScrollViewport(probe: scrollProbe)
    #endif
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
      placement.viewport = frame
      updateReadingPosition()
    }
    .onScrollPhaseChange { old, new in
      scrollPhase = new
      if new == .tracking || new == .interacting || new == .decelerating {
        endHold = nil
        visibilityCheck = nil
        if old == .idle { receiptViewport.sample(force: true) }
        placement.cancelRestoration()
        requestEarlierIfNeeded()
      }
      #if DEBUG
      scrollProbe?.phase = new
      #endif
      if new == .idle {
        if old != .idle { receiptViewport.flush() }
        publishWindow(conversation.window)
        ensureVisibleAfterUpdate()
      }
    }
    .onScrollGeometryChange(for: ScrollPlace.self) { geometry in
      let below = geometry.contentSize.height - geometry.visibleRect.maxY + geometry.contentInsets.bottom
      #if DEBUG
      if MacTranscriptPosition.tracing {
        BotroomLog.diagnostics.debug("UNREAD-GEOMETRY chat=\(conversation.chatId, privacy: .private) below=\(below, privacy: .public)")
      }
      #endif
      guard geometry.containerSize.height > 0 else {
        return ScrollPlace(nearTop: false, nearBottom: true, farFromBottom: false, laidOut: false)
      }
      return ScrollPlace(nearTop: geometry.contentOffset.y + geometry.contentInsets.top < geometry.containerSize.height,
                         nearBottom: below < 80, farFromBottom: below > geometry.containerSize.height,
                         containerSize: geometry.containerSize)
    } action: { old, place in
      guard place.laidOut else { return }
      #if DEBUG
      if MacTranscriptPosition.tracing { BotroomLog.diagnostics.debug("UNREAD-PLACE chat=\(conversation.chatId, privacy: .private) near=\(place.nearBottom, privacy: .public) far=\(place.farFromBottom, privacy: .public)") }
      #endif
      latestPlace = place
      if old.laidOut, old.containerSize != place.containerSize, followingBottom { holdEnd() }
      guard endHold == nil else { return }
      applyPlace(place)
    }
    .onChange(of: conversation.window) { old, new in
      guard new != old else { return }
      if !prepends(new) && new?.workFacts == renderedWindow?.workFacts || scrollPhase == .idle { publishWindow(new) }
      if let new { composer?.settle(with: new) }
      if followingBottom {
        position.scrollTo(edge: .bottom)
      } else if (new?.total ?? 0) > (old?.total ?? 0) || (new?.liveText != nil && new?.liveText != old?.liveText) {
        newBelow = true
      }
      if new?.liveText == nil { ensureVisibleAfterUpdate() }
    }
    .onChange(of: working) { wasWorking, nowWorking in
      if wasWorking && !nowWorking { ensureVisibleAfterUpdate() }
    }
    .onChange(of: composer?.sendCount) { old, count in
      if let count, count > (old ?? 0) { jumpToLatest() }
    }
    .onChange(of: composer?.outgoing) { _, _ in
      if followingBottom {
        position.scrollTo(edge: .bottom)
      }
    }
    .onChange(of: conversation.revealRevision) { _, _ in
      if let id = conversation.revealedMessage {
        #if DEBUG
        if MacTranscriptPosition.tracing { BotroomLog.diagnostics.debug("UNREAD-REVEAL id=\(id, privacy: .private)") }
        #endif
        followingBottom = false
        endHold = nil
        placement.restore(id: id, offset: 0)
        if placement.rows[id] == nil { layOutAgain() }
        position.scrollTo(id: id, anchor: .top)
      }
    }
    .onChange(of: conversation.landsOnTarget) { _, lands in
      guard !lands, conversation.revealedMessage == nil, conversation.readingAnchor == nil else { return }
      followingBottom = true
      placement.cancelRestoration()
      layOutAgain()
      position.scrollTo(edge: .bottom)
    }
    .task(id: interactionReadKey) { await readInteractions() }
    .safeAreaInset(edge: .bottom, spacing: 0) { interactionNotice }
    .overlay(alignment: .bottomTrailing) {
      let showJump = farFromBottom || conversation.window?.hasLater == true
      Group {
        if showJump {
          JumpToLatest(newBelow: newBelow, action: jumpToLatest)
            .padding(.trailing, 16)
            .padding(.bottom, 12)
            .transition(reduceMotion ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
        }
      }
      .animation(reduceMotion ? nil : TactileMotion.snappy, value: showJump)
    }
    .overlay {
      switch conversation.phase {
      case .failed:
        VStack(spacing: 10) {
          Text(Copy.conversationFailed).font(Typography.body).foregroundStyle(Palette.muted)
          Button(Copy.tryAgain) { Task { await conversation.open() } }
            .buttonStyle(.plain)
            .foregroundStyle(Palette.primary)
        }
      case .loading:
        TranscriptSkeleton()
      case .loaded where conversation.window?.total == 0 && cardSlots(conversation.window).isEmpty:
        EmptyConversation(bot: bot)
      case .idle, .loaded:
        EmptyView()
      }
    }
    .onAppear {
      #if DEBUG
      if MacTranscriptPosition.tracing { BotroomLog.diagnostics.debug("UNREAD-APPEAR chat=\(conversation.chatId, privacy: .private)") }
      #endif
      conversation.begin(visit)
      placement.start()
      #if DEBUG
      scrollProbe?.owner = visit
      scrollProbe?.userPosition = { position.isPositionedByUser }
      scrollProbe?.renderedCount = { renderedWindow?.messages.count ?? 0 }
      scrollProbe?.jump = jumpToLatest
      scrollProbe?.jumpVisible = { farFromBottom }
      scrollProbe?.scrollToStart = { followingBottom = false; endHold = nil; position.scrollTo(edge: .top) }
      #endif
      renderedWindow = conversation.window
      if let anchor = retainedReadingAnchor {
        placement.restore(id: anchor, offset: conversation.readingAnchorOffset)
        position.scrollTo(id: anchor, anchor: .top)
        followingBottom = false
      }
      if conversation.landsOnTarget { followingBottom = false }
      updateReadingPosition()
    }
    .task(id: ObjectIdentifier(conversation)) {
      await conversation.open()
      await conversation.attention?.open(window: conversation.window)
    }
    .onDisappear {
      #if DEBUG
      if MacTranscriptPosition.tracing { BotroomLog.diagnostics.debug("UNREAD-DISAPPEAR chat=\(conversation.chatId, privacy: .private) following=\(followingBottom, privacy: .public)") }
      #endif
      let saved = placement.saved
      endHold = nil
      visibilityCheck = nil
      placement.stop()
      #if DEBUG
      if scrollProbe?.owner == visit {
        scrollProbe?.userPosition = nil
        scrollProbe?.renderedCount = nil
        scrollProbe?.jump = nil
        scrollProbe?.jumpVisible = nil
        scrollProbe?.scrollToStart = nil
      }
      #endif
      conversation.leave(visit, readingAnchor: followingBottom ? nil : saved?.id, offset: followingBottom ? 0 : Double(saved?.offset ?? 0))
    }
    .accessibilityIdentifier("conversation.transcript")
    .accessibilityRotor("Bot replies") {
      ForEach((renderedWindow?.messages ?? []).filter { $0.speaker == .bot }) { message in
        AccessibilityRotorEntry(String(message.text.prefix(60)), id: message.id)
      }
    }
    #endif
    }
    #if os(iOS)
    .sheet(item: $emojiTarget) { selection in
      if let interactions {
        EmojiReactionPicker(target: selection.id, store: interactions, writable: true) { emojiTarget = nil }
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
          .presentationDetents([.height(170)])
          .presentationDragIndicator(.visible)
      }
    }
    #else
    .sheet(item: $emojiTarget) { selection in
      if let interactions {
        EmojiReactionPicker(target: selection.id, store: interactions, writable: true) { emojiTarget = nil }
      }
    }
    #endif
    #if os(macOS)
    .focusedSceneValue(\.messageMenu, messageMenu)
    #endif
    .background { ConversationReceiptProbe(measurements: receiptViewport).allowsHitTesting(false) }
    .overlay(alignment: .top) {
      if let attention = conversation.attention {
        EarlierUnreadPill(attention: attention) { target in Task { await conversation.revealUnread(target) } }
      }
    }
    .safeAreaInset(edge: .top, spacing: 0) {
      VStack(spacing: 4) {
        unreadNavigation
        if let error = conversation.viewError {
          Text(error).font(Typography.caption).foregroundStyle(Palette.muted)
          Button(Copy.tryAgain) { Task { await conversation.retryView() } }.disabled(conversation.changingView)
        }
      }
    }
    .onAppear { configureReceipts(); receiptViewport.start() }
    .onDisappear { receiptViewport.stop() }
    .onChange(of: receiptsAllowed) { _, _ in configureReceipts() }
    .onChange(of: receiptVisibilityRevision) { _, _ in receiptViewport.schedule() }
    .onChange(of: conversation.attention?.revision) { _, _ in receiptViewport.schedule() }
    .onChange(of: conversation.window.map { [$0.firstId, $0.lastId] }) { _, _ in
      Task { await conversation.attention?.refresh(window: conversation.window, onlyIfWindowChanged: true) }
      receiptViewport.schedule()
    }
  }

  private func configureReceipts() {
    receiptViewport.allowed = { receiptsAllowed }
    receiptViewport.needsPreview = { conversation.attention?.needsInitialMeasurement == true }
    receiptViewport.preview = { conversation.attention?.previewVisible($0) }
    receiptViewport.visible = { ids in
      Task {
        await conversation.attention?.recordVisible(
          ids,
          pageReceipts: conversation.receipts,
          allowed: receiptsAllowed
        )
      }
    }
    receiptViewport.schedule()
  }

  private func refreshAttention() {
    Task { await conversation.attention?.refresh(window: conversation.window) }
    receiptViewport.schedule()
  }

  @ViewBuilder private var unreadNavigation: some View {
    if let attention = conversation.attention {
      Group {
        if attention.readFailed && live && !unreadFailureHidden {
          HStack(spacing: 8) {
            Text(Copy.unreadFailed)
            Button(Copy.tryAgain) { refreshAttention() }
            DismissCross(identifier: "conversation.unreadFailed.dismiss") { unreadFailureHidden = true }
          }
          .font(Typography.caption).foregroundStyle(Palette.muted).padding(.horizontal, 8)
        }
      }
      .onChange(of: attention.readFailed) { _, failed in if !failed { unreadFailureHidden = false } }
    }
  }

  private func cardSlots(_ window: TranscriptWindow?) -> [CardSlot] {
    let notBefore = window?.hasEarlier == true ? window?.messages.compactMap(\.date).first : nil
    let searches = room == nil ? [] : SearchSetupMark.slots(window?.searchSetups ?? [], notBefore: notBefore)
    guard let cards else { return searches }
    let personWrote = window.map { $0.hasEarlier || $0.messages.contains { $0.speaker == .person } } ?? true
    return cards.store.slots(bot: cards.bot.name, zone: cards.zone, notBefore: notBefore, personWrote: personWrote)
      + cards.store.records.slots(calls: window?.preferenceCalls ?? [], notBefore: notBefore) + searches
  }

  private func transcriptRow(_ row: TranscriptRow) -> some View {
    Group {
      if case .card(let id) = row, let room, let mark = SearchSetupMark.mark(slot: id, in: conversation.window?.searchSetups ?? []) {
        SearchSetupCardRow(mark: mark, room: room)
      } else if case .card(let id) = row {
        if let cards {
          if cards.store.records.record(id) != nil { TranscriptRecordRow(context: cards, id: id) } else { DecisionCardRow(context: cards, id: id) }
        }
      } else {
        messageRow(row)
      }
    }
    .modifier(ArrivalPulse(conversation: conversation, row: row.id, bot: bot))
  }

  private func failureMoment(of row: TranscriptRow) -> FailureMoment {
    guard case .message(let message) = row, message.failure != nil else { return .current }
    return .of(message, in: conversation.window?.messages ?? [], working: working)
  }

  private func retryBooked(for row: TranscriptRow) -> Bool {
    guard case .message(let message) = row, let doctor else { return false }
    return doctor.state.messageId == message.id && doctor.state.skippable
  }

  private func messageRow(_ row: TranscriptRow) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      if let target = conversation.attention?.divider, row.id == "\(target.entryId)/\(target.messageIndex)" { NewMessagesDivider() }
      if case .work(let work) = row {
        TranscriptWorkRow(work: work) {
          showDetails(TranscriptMessage(id: work.id, entryId: "", speaker: .bot, text: "", runId: work.runId))
        }
      } else {
      TranscriptRowView(row: row, bot: bot, calendar: calendar, reveal: reveal, actions: actions, moment: failureMoment(of: row), retryBooked: retryBooked(for: row))
      .opacity(replacement(of: row) == nil ? 1 : 0.6)
      .environment(\.messageAttachmentAccess, composer.map(MessageAttachmentAccess.init))
      .background {
        if case .message(let message) = row, message.speaker == .bot, message.output == nil {
          ConversationReceiptProbe(measurements: receiptViewport, messageID: message.id).allowsHitTesting(false)
        }
      }
      }
      if case .message(let message) = row, let replacement = replacement(of: row) {
        ReplacedCaption(message: message, replacement: replacement, reveal: reveal)
      } else if case .message(let message) = row, message.output == nil {
        if message.editOf != nil { EditedCaption() }
        MessageQuickActions(message: message, store: interactions, reply: { reply(to: message) }, details: { showDetails(message) },
                            listen: message.speaker == .bot && message.failure == nil ? reader.map { reader in { reader.toggle(message) } } : nil,
                            isReading: { reader?.isReading(message) == true },
                            listenState: reader.map { reader in { reader.state(message) } },
                            listenBlocked: reader?.blocked() == true,
                            extra: actions?.items(for: message) ?? [],
                            presentationChanged: { covered in receiptViewport.cover(covered, messageID: message.id) })
      }
      if case .message(let message) = row, message.failure != nil, let composer, !working, composer.replyRetry.isRetryableFailure(message) {
        if actions?.availability.startedWork == true { StartedWorkNote() }
        RetryReplyButton(busy: composer.replyRetry.busy) { retryReply(message) }.disabled(!live || !composer.replyRetry.canRetry(message))
      }
      if case .message(let message) = row, let actions, let cut = actions.availability.cut, cut.messageId == message.id {
        Text(cut.ranOutOfTime ? Copy.replyOutOfTime : Copy.replyCutOff).font(Typography.meta).foregroundStyle(Palette.muted)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityIdentifier("conversation.cut")
        if cut.canRetry {
          if actions.availability.startedWork { StartedWorkNote() }
          RetryReplyButton(busy: actions.composer.replyRetry.busy) { actions.retry(cut) }.disabled(!live || !actions.composer.replyRetry.canRetry(cut))
        }
      }
      if case .message(let message) = row, message.failure != nil, let doctor, doctor.state.messageId == message.id {
        DoctorLineView(access: doctor)
      }
    }
    .contextMenu {
      if case .message(let message) = row, message.output == nil, replacement(of: row) == nil {
        let items = actions?.items(for: message) ?? []
        Button(Copy.copyMessage, systemImage: "doc.on.doc") { MessagePasteboard.copy(message.failure ?? message.text) }
        ShareLink(item: message.failure ?? message.text) {
          Label("Share", systemImage: "square.and.arrow.up")
        }
        if message.speaker == .bot, message.failure == nil, let reader {
          let state = reader.state(message)
          Button(ReplyReader.label(state), systemImage: ReplyReader.symbol(state)) { reader.toggle(message) }.disabled(reader.blocked())
        }
        if message.reference != nil { Button("Reply", systemImage: "arrowshape.turn.up.left") { reply(to: message) } }
        if message.speaker == .bot, let target = message.reference, let interactions { MessageReactionMenu(target: target, store: interactions) { emojiTarget = EmojiTarget(id: target) } }
        MessageActionButtons(items: items.filter(\.inRow))
        if message.speaker == .bot {
          Button(Copy.howDone, systemImage: "list.bullet.rectangle") { showDetails(message) }
        }
        MessageActionButtons(items: items.filter { !$0.inRow })
        if let find {
          Button(SearchWords.find(in: bot.name), systemImage: "magnifyingglass", action: find).accessibilityIdentifier("message.find")
        }
      }
    }
  }

  #if os(macOS)
  private var messageMenu: MessageMenu? {
    guard let actions, let interactions, let reader else { return nil }
    return MessageMenu(context: actions, interactions: interactions, reader: reader, reply: { reply(to: $0) }, details: showDetails,
                       moreEmoji: { emojiTarget = EmojiTarget(id: $0) })
  }
  #endif

  private func replacement(of row: TranscriptRow) -> MessageReplacement? {
    guard case .message(let message) = row else { return nil }
    return actions?.availability.replacements[message.id]
  }

  private func reveal(_ target: MessageReference) {
    Task { await conversation.reveal(target) }
  }

  private func reply(to message: TranscriptMessage, haptic: Haptics.Kind = .tap) {
    guard let target = message.reference else { return }
    Haptics.play(haptic)
    composer?.replyTo = QuotedMessage(target: target, role: message.speaker == .person ? "user" : "assistant", text: String(message.text.prefix(600)))
  }

  private var interactionReadKey: String {
    let targets = conversation.window?.messages.compactMap(\.reference) ?? []
    return String(interactionRevision) + targets.map { "\($0.entryId)/\($0.messageIndex)" }.joined(separator: "|")
  }

  private func readInteractions() async {
    await interactions?.read(conversation.window?.messages.compactMap(\.reference) ?? [])
  }

  @ViewBuilder private var interactionNotice: some View {
    if let error = interactions?.error {
      HStack(spacing: 12) {
        Text(error).font(Typography.caption).foregroundStyle(Palette.destructive)
        if interactions?.pending != nil {
          Button("Try again") { Task { await interactions?.retry() } }.disabled(interactions?.busy == true || !live)
          Button("Discard") { Task { await interactions?.discardPending() } }
            .foregroundStyle(Palette.muted)
            .disabled(interactions?.busy == true)
        } else {
          DismissCross(identifier: "conversation.reaction.dismiss") { interactions?.dismissError() }
        }
      }.padding(8).background(Palette.background)
    } else if let id = conversation.waitingCardId, let cards, let notice = conversation.revealError {
      VStack(spacing: 0) {
        Text(notice)
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .fixedSize(horizontal: false, vertical: true)
        if conversation.needsCardRetry {
          if conversation.phase == .loaded {
            Button { Task { await cards.store.refresh() } } label: {
              Text(Copy.tryAgain).frame(minHeight: 44)
            }
            .accessibilityIdentifier("conversation.retryRequest")
          }
        } else if let open = cards.openPanel {
          let link = CardRecordLine.PanelLink(botId: bot.id, tab: "requests", label: "Open waiting requests")
          Button { open(link) } label: {
            Text(link.label).fixedSize(horizontal: false, vertical: true).frame(minHeight: 44)
          }
          .accessibilityIdentifier("conversation.openRequests")
        }
      }
      .padding(.horizontal, 44)
      .frame(maxWidth: .infinity)
      .overlay(alignment: .topTrailing) {
        DismissCross(identifier: "conversation.reveal.dismiss") { conversation.clearRevealError() }
      }
      .background(Palette.background)
      .onChange(of: cards.store.readRevision, initial: true) { _, _ in
        Task {
          guard conversation.waitingCardId == id else { return }
          await conversation.resumeWaitingCard(in: cards.store)
        }
      }
    } else if let notice = conversation.revealError {
      HStack(spacing: 12) {
        Text(notice)
          .font(Typography.caption)
          .foregroundStyle(conversation.isInformationalRevealNotice ? Palette.muted : Palette.destructive)
        if conversation.canOpenRequests, let openRequests {
          Button("Open Requests") {
            Haptics.play(.tap)
            conversation.clearRevealError()
            openRequests()
          }
          .font(Typography.caption.weight(.medium))
          .foregroundStyle(Palette.info)
          .buttonStyle(.plain)
          .fixedSize(horizontal: true, vertical: false)
          .accessibilityIdentifier("conversation.reveal.openRequests")
        }
        DismissCross(identifier: "conversation.reveal.dismiss") { conversation.clearRevealError() }
      }.padding(8).background(Palette.background)
    }
  }

  private func outgoingRow(_ message: OutgoingMessage) -> some View {
    OutgoingRiseRow {
      VStack(alignment: .trailing, spacing: 4) {
        PersonBubble(text: message.text, bot: bot, quote: message.replyPreview, attachments: message.attachments.map(\.message))
          .environment(\.messageAttachmentAccess, composer.map(MessageAttachmentAccess.init))
          .opacity(message.state == .sending || message.state == .checking ? 0.86 : 1)
        if message.slow { Text(Copy.sending).font(Typography.caption).foregroundStyle(Palette.muted) }
        if message.state == .sent(steered: true) {
          Text(Copy.steered).font(Typography.caption).foregroundStyle(Palette.muted)
        }
      }
    }
  }

  private var liveAcknowledgement: String? {
    guard (conversation.window?.liveText ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
    return room?.acknowledgement(forBot: bot.id, chatId: conversation.chatId)
  }

  private var statusRow: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let acknowledgement = liveAcknowledgement {
        HStack(alignment: .top, spacing: 10) {
          RosterFace(bot: bot, size: 20).padding(.top, 2).accessibilityHidden(true)
          Text(acknowledgement)
            .font(Typography.body)
            .foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityIdentifier("conversation.acknowledgement")
      }
      workRow
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder private var workRow: some View {
    if let composer {
      HStack(spacing: 10) {
        if working && !composer.trimmedIsEmpty && composer.stopRetry == nil {
          Button(Copy.stop) {
            Haptics.play(.stop)
            Task { await composer.stop() }
          }
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .disabled(!live || composer.stopPressed || composer.stopping || composer.busy || composer.recovering || composer.replyRetry.busy || composer.replyRetry.awaitingRun || composer.recoverable.contains(where: { $0.state == .unknown }) || composer.activeRunId() == nil)
        }
        if composer.stopping {
          Text(Copy.stopping).font(Typography.caption).foregroundStyle(Palette.muted)
        } else if composer.awaitingReply && (bot.activity?.state ?? "idle") == "idle" {
          StatusLineFace(bot: thinkingBot, activity: BotActivity(state: "thinking"), words: Copy.thinking, performing: !reduceMotion, live: live)
          LightBandText(text: Copy.thinking, running: live && !reduceMotion)
        } else {
          StatusLine(bot: bot, chatId: conversation.chatId, live: live, onReview: reviewPending, onOpenRequests: openRequests)
        }
      }
      .frame(minHeight: StatusLine.height)
    } else {
      StatusLine(bot: bot, chatId: conversation.chatId, live: live, onReview: reviewPending, onOpenRequests: openRequests)
    }
  }

  private func reviewPending(_ target: String?) {
    if let target, let cards {
      if cards.store.phase == .loaded, cards.store.card(target) == nil {
        openRequests?()
        return
      }
      conversation.expect(.card(target), cards: cards.store)
      return
    }
    if let first = cards?.store.pending.first, let cards {
      conversation.expect(.card(first.id), cards: cards.store)
      return
    }
    openRequests?()
  }

  #if os(macOS)
  private func applyPlace(_ place: ScrollPlace) {
    followingBottom = place.nearBottom && conversation.window?.hasLater != true
    if scrollPhase != .idle, followingBottom { conversation.clearUnreadLanding() }
    if place.nearBottom { newBelow = false }
    placement.nearTop = place.nearTop
    requestEarlierIfNeeded()
  }

  private func holdEnd() {
    let hold = UUID()
    endHold = hold
    Task {
      for _ in 0..<10 {
        position.scrollTo(edge: .bottom)
        try? await Task.sleep(for: .milliseconds(50))
        guard endHold == hold else { return }
      }
      if placement.isBlankViewport(hasContent: !(renderedWindow?.messages.isEmpty ?? true)) {
        layOutAgain()
        position.scrollTo(edge: .bottom)
      }
      endHold = nil
      if let latestPlace { applyPlace(latestPlace) }
    }
  }

  private func ensureVisibleAfterUpdate() {
    let token = UUID()
    visibilityCheck = token
    Task {
      for delay in [180, 320] {
        try? await Task.sleep(for: .milliseconds(delay))
        guard visibilityCheck == token else { return }
        guard scrollPhase == .idle, endHold == nil, conversation.window?.liveText == nil else { continue }
        let hasMessages = !(renderedWindow?.messages.isEmpty ?? true)
        guard placement.isBlankViewport(hasContent: hasMessages) else {
          visibilityCheck = nil
          return
        }
        let saved = placement.saved
        layOutAgain()
        if followingBottom {
          position.scrollTo(edge: .bottom)
        } else if let saved {
          placement.restore(id: saved.id, offset: saved.offset)
          position.scrollTo(id: saved.id, anchor: .top)
        } else {
          position.scrollTo(edge: .bottom)
        }
      }
      if visibilityCheck == token { visibilityCheck = nil }
    }
  }

  private func requestEarlierIfNeeded() {
    guard placement.nearTop, placement.canLoadEarlier,
          conversation.window?.hasEarlier == true, !conversation.loadingEarlier else { return }
    Task { await loadEarlier() }
  }

  private func updateReadingPosition() {
    if scrollPhase == .tracking || scrollPhase == .interacting || scrollPhase == .decelerating {
      receiptViewport.sample()
    } else {
      receiptViewport.schedule()
    }
    placement.layoutChanged(followingBottom: { followingBottom },
                            userScrolling: { scrollPhase == .tracking || scrollPhase == .interacting || scrollPhase == .decelerating }) { id, anchor in
      position.scrollTo(id: id, anchor: anchor)
    }
  }

  private func prepends(_ next: TranscriptWindow?) -> Bool {
    guard let first = renderedWindow?.messages.first,
          let index = next?.messages.firstIndex(where: { $0.id == first.id }) else { return false }
    return index > 0
  }

  private func publishWindow(_ next: TranscriptWindow?) {
    guard next != renderedWindow else { return }
    let workChanged = next?.workFacts != renderedWindow?.workFacts
    let anchor = (prepends(next) || workChanged && !followingBottom) ? placement.position() : nil
    if workChanged, !followingBottom, let saved = placement.saved { placement.restore(id: saved.id, offset: saved.offset) }
    renderedWindow = next
    if let anchor { position = anchor }
  }
  #endif

  private func loadEarlier() async {
    await conversation.loadEarlier()
  }

  private func jumpToLatest() {
    conversation.clearUnreadLanding()
    followingBottom = true
    newBelow = false
    #if os(macOS)
    placement.cancelRestoration()
    if placement.isBlankViewport(hasContent: !(renderedWindow?.messages.isEmpty ?? true)) {
      layOutAgain()
    }
    #endif
    if conversation.window?.hasLater == true {
      Task {
        await conversation.loadLatest()
        position.scrollTo(edge: .bottom)
        #if os(macOS)
        ensureVisibleAfterUpdate()
        #endif
      }
    } else {
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.24)) { position.scrollTo(edge: .bottom) }
      #if os(macOS)
      ensureVisibleAfterUpdate()
      #endif
    }
  }
}

struct ScrollPlace: Equatable {
  var nearTop: Bool
  var nearBottom: Bool
  var farFromBottom: Bool
  var laidOut = true
  var containerSize: CGSize = .zero
}

struct LoadEarlierRow: View {
  let loading: Bool
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      Text(loading ? Copy.loadingEarlier : Copy.loadEarlier)
        .font(Typography.caption)
        .foregroundStyle(Palette.muted)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
    }
    .buttonStyle(.plain)
    .disabled(loading)
    .accessibilityIdentifier("conversation.loadEarlier")
  }
}

struct EarlierUnreadPill: View {
  let attention: ConversationAttention
  let show: (MessageReference) -> Void
  @ReducedMotion private var reduceMotion

  var body: some View {
    let count = attention.earlierUnreadCount
    Group {
      if count > 0 {
        Button {
          Haptics.play(.tap)
          if let target = attention.showFirstUnread() { show(target) }
          Task { await attention.readAll() }
        } label: {
          Label(Copy.earlierUnread(count), systemImage: "arrow.up")
            .font(Typography.caption)
            .foregroundStyle(Palette.info)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(Palette.card, in: Capsule())
            .overlay(Capsule().strokeBorder(Palette.border, lineWidth: 1))
            .frame(minHeight: 44)
            .contentShape(Capsule())
        }
        .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 20))
        .padding(.top, 6)
        .transition(.asymmetric(insertion: .identity, removal: .opacity))
        .accessibilityIdentifier("conversation.earlierUnread")
      }
    }
    .animation(reduceMotion ? nil : TactileMotion.snappy, value: count > 0)
  }
}

struct JumpToLatest: View {
  let newBelow: Bool
  let action: () -> Void
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    Button {
      Haptics.play(.tap)
      action()
    } label: {
      Image(systemName: "chevron.down")
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(Palette.foreground)
        .frame(width: 38, height: 38)
        .modifier(JumpSurface(reduceTransparency: reduceTransparency, scheme: scheme))
        .overlay(alignment: .topTrailing) {
          if newBelow {
            Circle()
              .fill(Palette.info)
              .frame(width: 8, height: 8)
              .offset(x: -1, y: 1)
          }
        }
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 38, hoverOpacity: 0))
    .accessibilityLabel(Text(Copy.jumpToLatest))
    .accessibilityIdentifier("conversation.jumpToLatest")
  }
}

private struct JumpSurface: ViewModifier {
  let reduceTransparency: Bool
  let scheme: ColorScheme

  func body(content: Content) -> some View {
    if !reduceTransparency {
      content.glassEffect(.regular.interactive(), in: .circle)
    } else {
      content
        .background(Palette.card, in: Circle())
        .overlay(Circle().strokeBorder(Palette.border, lineWidth: 1))
    }
  }
}

private struct OutgoingRiseRow<Content: View>: View {
  @ViewBuilder let content: () -> Content
  @State private var settled = false
  @ReducedMotion private var reduceMotion

  var body: some View {
    content()
      .offset(y: settled || reduceMotion ? 0 : 8)
      .opacity(settled || reduceMotion ? 1 : 0.01)
      .onAppear {
        guard !settled else { return }
        if reduceMotion {
          settled = true
        } else {
          withAnimation(TactileMotion.snappy) { settled = true }
        }
      }
  }
}

struct TranscriptRowView: View {
  let row: TranscriptRow
  let bot: RosterBot
  var calendar: Calendar = .current
  var reveal: (MessageReference) -> Void = { _ in }
  var actions: MessageActionContext? = nil
  var moment: FailureMoment = .current
  var retryBooked = false

  var body: some View {
    switch row {
    case .day(let date, _):
      Text(DayCaption.text(date, calendar: calendar))
        .font(ConversationAppearance.caption.weight(.medium))
        .monospacedDigit()
        .foregroundStyle(Palette.muted)
        .frame(maxWidth: .infinity)
        .padding(.top, 12).padding(.bottom, 10)
    case .work(let work):
      TranscriptWorkRow(work: work, open: {})
    case .card:
      EmptyView()
    case .message(let message):
      if let output = message.output {
        TranscriptOutputView(message: message, output: output, actions: actions)
      } else if let failure = message.failure {
        FailureRow(bot: bot, text: failure, detail: message.failureDetail, moment: moment, retryBooked: retryBooked)
      } else if message.speaker == .person {
        PersonBubble(text: message.text, bot: bot, quote: message.replyTo, attachments: message.attachments ?? [], reveal: reveal)
      } else {
        BotBubble(text: message.text, media: message.media)
      }
    }
  }
}

struct PersonBubbleStyle {
  let background: Color
  let foreground: Color
  let edge: Color?
  let tinted: Bool

  static func resolve(bot: RosterBot?, accent: AccentPreference, scheme: ColorScheme) -> PersonBubbleStyle {
    guard accent == .bot, let bot else {
      return PersonBubbleStyle(background: Palette.accent, foreground: Palette.foreground, edge: nil, tinted: false)
    }
    let color = RosterFace.spec(for: bot).color
    let theme: FaceTheme = scheme == .dark ? .dark : .light
    let bubble = FacePalette.shared.bubble(color, theme: theme)
    return PersonBubbleStyle(
      background: Self.color(bubble.background),
      foreground: Self.color(bubble.foreground),
      edge: bubble.border.map(Self.color),
      tinted: true
    )
  }

  private static func color(_ rgba: FaceRGBA) -> Color {
    Color(.sRGB, red: rgba.red, green: rgba.green, blue: rgba.blue, opacity: rgba.alpha)
  }
}

struct PersonBubble: View {
  let text: String
  let bot: RosterBot
  var quote: QuotedMessage? = nil
  var attachments: [MessageAttachment] = []
  var reveal: (MessageReference) -> Void = { _ in }
  @Environment(\.conversationFont) private var conversationFont
  @Environment(\.colorScheme) private var colorScheme
  @AppStorage(AccentPreference.storageKey) private var accent = AccentPreference.bot

  var body: some View {
    let style = PersonBubbleStyle.resolve(bot: bot, accent: accent, scheme: colorScheme)
    HStack(spacing: 0) {
      Spacer(minLength: 48)
      VStack(alignment: .trailing, spacing: 6) {
      if !attachments.isEmpty { MessageAttachments(attachments: attachments) }
      VStack(alignment: .leading, spacing: 6) {
        if let quote {
          MessageQuotePreview(quote: quote, botName: bot.name, foreground: style.tinted ? style.foreground : nil) {
            reveal(quote.target)
          }
        }
        Text(text)
        .font(conversationFont)
        .lineSpacing(4)
        .foregroundStyle(style.foreground)
        .tint(style.tinted ? style.foreground : Palette.primary)
        .textSelection(.enabled)
      }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(style.background, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay {
          if let edge = style.edge {
            RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(edge, lineWidth: 1)
          }
        }
        .frame(maxWidth: 520, alignment: .trailing)
        .accessibilityIdentifier("conversation.person")
      }
    }
  }

}

struct BotBubble: View {
  let text: String
  var media: [String: String]? = nil
  var body: some View {
    MessageText(markdown: text, media: media)
      .lineSpacing(4)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.top, 12)
      .accessibilityIdentifier("conversation.bot")
  }
}

struct RetryReplyButton: View {
  let busy: Bool
  let action: () -> Void

  var body: some View {
    Button(busy ? "Retrying…" : Copy.retryReply, action: action)
      .buttonStyle(.bordered)
      .controlSize(.small)
      .frame(minHeight: 44)
      .accessibilityIdentifier("conversation.retry")
  }
}

struct StartedWorkNote: View {
  var body: some View {
    Text(Copy.startedWork).font(Typography.meta).foregroundStyle(Palette.muted)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityIdentifier("conversation.startedWork")
  }
}

struct FailureRow: View {
  let bot: RosterBot
  let text: String
  var detail: String? = nil
  var moment: FailureMoment = .current
  var retryBooked = false
  @State private var open = false

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      RosterFace(bot: bot, size: FaceSize.transcript).opacity(moment == .past ? 0 : 1).accessibilityHidden(moment == .past)
      VStack(alignment: .leading, spacing: 6) {
        switch moment {
        case .recovering:
          Text(Copy.recovering(text)).font(Typography.body).foregroundStyle(Palette.muted)
        case .past:
          if detail == nil { Text(Copy.earlierFailure(text)).font(Typography.meta).foregroundStyle(Palette.muted) }
          else { disclosure(Copy.earlierFailure(text)) }
        case .current:
          headline.font(Typography.body).textSelection(.enabled)
          if detail != nil { disclosure(Copy.failureDetails) }
        }
        if open, moment != .recovering, let detail {
          Text(detail).font(Typography.meta.monospaced()).foregroundStyle(Palette.muted).textSelection(.enabled)
        }
      }
      Spacer(minLength: 0)
    }
    .accessibilityIdentifier("conversation.failure")
  }

  private var headline: Text {
    if retryBooked { return Text(text).foregroundStyle(Palette.foreground) }
    return Text("\(Text(Copy.couldntFinish).fontWeight(.medium).foregroundStyle(Palette.destructive))\(Text(" · ").foregroundStyle(Palette.muted))\(Text(text).foregroundStyle(Palette.foreground))")
  }

  private func disclosure(_ label: String) -> some View {
    Button { open.toggle() } label: {
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text(label).multilineTextAlignment(.leading)
        Image(systemName: "chevron.right").imageScale(.small).rotationEffect(.degrees(open ? 90 : 0)).accessibilityHidden(true)
      }
      .frame(minHeight: 28)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .font(Typography.meta)
    .foregroundStyle(Palette.muted)
    .accessibilityValue(open ? "Expanded" : "Collapsed")
  }
}

struct StopNoticeRow: View {
  let bot: RosterBot
  let text: String
  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      RosterFace(bot: bot, size: FaceSize.transcript)
      Text(text)
        .font(Typography.body)
        .foregroundStyle(Palette.foreground)
        .textSelection(.enabled)
      Spacer(minLength: 0)
    }
    .padding(.top, 12)
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("conversation.stopNotice")
  }
}

private struct ConversationTopInset: View {
  let preview: NotificationPreview?
  let cacheFailed: Bool

  var body: some View {
    VStack(spacing: 6) {
      if let preview {
        HStack(alignment: .top, spacing: 10) {
          VStack(alignment: .leading, spacing: 2) {
            Text(preview.title).font(Typography.caption).foregroundStyle(Palette.muted)
            Text(preview.body).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(3)
          }
          Spacer(minLength: 4)
          ProgressView().controlSize(.small)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .padding(.horizontal, 16).padding(.top, 8)
        .frame(maxWidth: ConversationAppearance.width)
        .accessibilityIdentifier("conversation.notificationPreview")
      }
      if cacheFailed {
        Text(Copy.conversationCacheFailed).font(Typography.caption).foregroundStyle(Palette.muted)
          .padding(8).accessibilityIdentifier("conversation.cacheError")
      }
    }
  }
}
