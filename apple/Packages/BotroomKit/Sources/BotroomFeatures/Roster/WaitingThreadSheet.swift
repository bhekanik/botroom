import BotroomCore
import BotroomDesign
import SwiftUI

struct WaitingThreadSheet: View {
  let thread: WaitingThread
  let bot: RosterBot
  let room: RoomStore
  let title: String
  var groupTitle: String? = nil
  @State private var outputs = OutputDesk()
  @State private var desk = MessageActionDesk()
  @State private var ownPlayer = MessageReadAloud()
  @Environment(MessageReadAloud.self) private var sharedPlayer: MessageReadAloud?
  private var player: MessageReadAloud { sharedPlayer ?? ownPlayer }
  @State private var context: ConversationContext?
  @State private var details: RunDetailsSelection?
  @State private var modelPresented = false
  @State private var profilePresented = false
  @State private var profileRoute = ProfileRoute()
  @State private var settingsRoute = SettingsRoute()
  @State private var pendingSettings: SettingsPlace?
  @State private var pendingProfileSettings: SettingsPlace?
  @State private var pendingURL: URL?
  @State private var receiptVisibilityRevision = 0
  @Environment(SettingsRoute.self) private var hostSettings: SettingsRoute?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.calendar) private var calendar
  @Environment(\.openURL) private var openURL

  private var cards: CardContext {
    CardContext(store: room.cards(chatId: thread.chatId), bot: liveBot, address: room.profile.address, zone: room.timeZone ?? .current, chatId: thread.chatId,
                appleHealth: room.services.appleHealth,
                openAboutYou: { openSettingsPlace(.about) },
                openSettings: { openSettingsPlace($0) },
                openPanel: { link in
                  guard let tab = ProfileTab.parse(link.tab) else { return }
                  let target = link.botId ?? bot.id
                  if target == bot.id {
                    profileRoute.tab = tab
                    profilePresented = true
                  } else if let url = link.url(at: room.profile.address) {
                    pendingURL = url
                    dismiss()
                  }
                })
  }

  private func openSettingsPlace(_ place: SettingsPlace) {
    if hostSettings != nil {
      pendingSettings = place
      dismiss()
    } else {
      settingsRoute.place = place
    }
  }

  private var composer: ComposerStore? {
    guard groupTitle == nil, thread.failure == nil, room.canWrite(inThread: thread.chatId) else { return nil }
    return room.composer(forThread: thread.chatId, botId: bot.id)
  }

  private var liveBot: RosterBot { room.bots.first { $0.id == bot.id } ?? bot }

  private var working: Bool {
    guard let composer else { return false }
    return Self.working(room: room, botId: bot.id, composer: composer, chatId: thread.chatId)
  }

  private static func working(room: RoomStore, botId: String, composer: ComposerStore, chatId: String) -> Bool {
    let activity = room.bots.first { $0.id == botId }?.activity
    let busy = room.runChats.first { $0.id == chatId }?.busy == true
    return composer.awaitingReply || busy || (StatusLine.performing.contains(activity?.state ?? "") && activity?.chatId == chatId)
  }

  private var voiceMode: VoiceModeStore { room.voicePreferences.voiceMode }

  private var voiceTarget: VoiceModeTarget? {
    guard let composer else { return nil }
    let chatId = thread.chatId
    let botId = bot.id
    return .conversation(bot: liveBot, room: room, composer: composer, working: { [room] in
      Self.working(room: room, botId: botId, composer: composer, chatId: chatId)
    }, player: player)
  }

  private var voiceFeed: VoiceFeed {
    let window = composer == nil ? nil : room.conversation(chatId: thread.chatId).window
    let last = window?.messages.last
    return VoiceFeed(count: window?.messages.count ?? 0, last: last?.id, length: last?.text.utf16.count ?? 0,
                     live: window?.liveText, busy: working, typing: composer?.trimmedIsEmpty == false)
  }

  private func reader(_ chatId: String) -> ReplyReader {
    ReplyReader(state: { player.replyState("\(chatId)|\($0.id)") },
                toggle: { player.toggle("\(chatId)|\($0.id)", markdown: $0.text, title: liveBot.name, room: room, chatId: chatId) },
                blocked: { voiceMode.active })
  }

  private struct ContextRead: Hashable {
    let chatId: String
    let writing: Bool
    let streaming: Bool
    let revision: Int
  }

  private var workspaceCalendar: Calendar {
    var result = calendar
    if let zone = room.timeZone { result.timeZone = zone }
    return result
  }

  var body: some View {
    let composer = composer
    let actions = composer.map {
      MessageActionContext(bot: liveBot, chatId: thread.chatId, room: room, conversation: room.conversation(chatId: thread.chatId),
                           composer: $0, working: working, desk: desk, threadContext: context)
    }
    NavigationStack {
      Group {
        if let failure = thread.failure {
          ScrollView {
            VStack(alignment: .leading, spacing: 12) {
              Text(failure).font(Typography.body.weight(.medium)).foregroundStyle(Palette.destructive)
                .accessibilityIdentifier("thread.failure")
              Text(Copy.handoffFailed(bot.name)).font(Typography.body).foregroundStyle(Palette.muted)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
          }
        } else {
          TranscriptList(conversation: room.conversation(chatId: thread.chatId), bot: liveBot, live: room.isStreaming, calendar: workspaceCalendar,
                         composer: composer, receiptsAllowed: scenePhase == .active && details == nil && outputs.opened == nil && !desk.covered && !modelPresented && !profilePresented,
                         receiptVisibilityRevision: receiptVisibilityRevision,
                         interactions: composer.map { _ in room.interactions(chatId: thread.chatId) }, interactionRevision: room.messageInteractionRevision,
                         reader: composer.map { _ in reader(thread.chatId) }, working: working,
                         retryReply: { message in
                           guard let composer else { return }
                           Task { await composer.replyRetry.retry(message); await room.read() }
                         }, showDetails: { details = RunDetailsSelection(id: $0.runId ?? "", model: $0.model) },
                         cards: cards, actions: actions, stopNotice: working ? nil : context?.stopNotice, room: room)
            .environment(\.messageImageAccess, MessageImageAccess(room: room))
            .environment(\.outputOpener, OutputOpener(chatId: thread.chatId, owner: ObjectIdentifier(outputs)) { outputs.opened = $0 })
            .opensOutputs(outputs, bot: liveBot, room: room, thread: thread.chatId, prefills: composer != nil)
            .accessibilityIdentifier("thread.transcript")
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Palette.background)
      .safeAreaInset(edge: .top, spacing: 0) { ConnectionLine(room: room) }
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if let groupTitle, thread.failure == nil {
          shelf(groupTitle)
        } else if let composer {
          VStack(spacing: 0) {
            MessagePlaybackBar(player: player)
            if let actions { MessageActionNoticeBar(context: actions) }
            ComposerView(composer: composer, bot: liveBot, connected: room.connection == .live && room.hasFreshSnapshot, working: working,
                         modelOverride: context?.modelOverride, modelExplanationPresented: $modelPresented, room: room)
          }
            .fixedSize(horizontal: false, vertical: true)
            .background { ConversationComposerBackground() }
            .accessibilityIdentifier("thread.composer")
        }
      }
      .navigationTitle(title)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("thread.close") } }
      .modifier(ConversationModelSheet(bot: liveBot, room: room, thread: thread.chatId, isPresented: $modelPresented) { ref in
        if ref == nil {
          let text = "Using \(liveBot.name)’s default model"
          desk.notice = MessageActionNotice(text: text, undoModel: room.models.undo?.target == .chat(thread.chatId))
          AccessibilityNotification.Announcement(text).post()
        }
      })
      .modifier(MessageActionSheets(context: actions, desk: desk))
      .sheet(isPresented: $profilePresented, onDismiss: {
        if let place = pendingProfileSettings {
          pendingProfileSettings = nil
          openSettingsPlace(place)
        }
      }) {
        NavigationStack {
          BotProfileView(bot: liveBot, room: room, route: profileRoute, close: { profilePresented = false },
                         onNavigateAway: {
                           profilePresented = false
                           dismiss()
                         },
                         onOpenSettings: { place in
                           pendingProfileSettings = place
                           profilePresented = false
                         })
          .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button(Copy.done) { profilePresented = false } }
          }
        }
        #if os(macOS)
        .frame(minWidth: 400, minHeight: 480)
        #endif
      }
      .sheet(item: $details, onDismiss: { receiptVisibilityRevision &+= 1 }) { selection in
        RunDetailsView(runId: selection.id, model: selection.model, room: room, bot: liveBot)
      }
      #if os(macOS)
      .voiceModeCommand(voiceMode, key: voiceTarget?.key, dictation: room.voicePreferences.dictation)
      #endif
    }
    .modifier(SettingsLinkRouter(room: room, route: settingsRoute, openSettings: hostSettings == nil ? nil : { openSettingsPlace($0) }))
    .task {
      if thread.failure == nil { await cards.store.refresh() } else { await room.attention.seeFailures(chatId: thread.chatId, chats: room.runChats) }
    }
    .task(id: thread.chatId) { await room.keepConversation(chatId: thread.chatId) }
    .task(id: composer.map { ObjectIdentifier($0) }) { await composer?.recover() }
    .task(id: ContextRead(chatId: thread.chatId, writing: composer != nil, streaming: room.isStreaming, revision: room.conversationContextRevision)) {
      if composer == nil { context = nil; return }
      let next = await room.readThreadContext(chatId: thread.chatId, botId: bot.id)
      guard !Task.isCancelled else { return }
      context = next
    }
    .modifier(VoiceModeVisit(store: voiceMode, target: voiceTarget, feed: voiceFeed, player: player, restoresPrevious: true))
    .onChange(of: desk.opening) { _, tab in
      guard let tab else { return }
      desk.opening = nil
      profileRoute.tab = tab
      profilePresented = true
    }
    .onChange(of: outputs.opened) { _, now in if now == nil { receiptVisibilityRevision &+= 1 } }
    .onChange(of: desk.covered) { _, now in if !now { receiptVisibilityRevision &+= 1 } }
    .onChange(of: scenePhase) { _, phase in if phase != .active { composer?.flushDraft() } }
    .onDisappear {
      composer?.flushDraft()
      ownPlayer.stop()
      if let url = pendingURL {
        pendingURL = nil
        Task { @MainActor in openURL(url) }
      }
      if let place = pendingSettings {
        pendingSettings = nil
        let target = hostSettings
        Task { @MainActor in target?.place = place }
      }
    }
    #if os(macOS)
    .frame(minWidth: 560, idealWidth: 680, minHeight: 480, idealHeight: 680)
    #else
    .presentationDetents([.large])
    .presentationBackground(Palette.background)
    #endif
  }

  private func shelf(_ group: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 12) { shelfWords(group); Spacer(minLength: 0); stopRetry; back(group) }
        VStack(alignment: .leading, spacing: 10) { shelfWords(group); stopRetry; back(group) }
      }
      stopFeedback
    }
    .padding(.horizontal, 16).padding(.vertical, 12)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Palette.border, lineWidth: 1) }
    .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 12)
    .frame(maxWidth: ConversationAppearance.width)
    .frame(maxWidth: .infinity)
    .background(Palette.background)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("thread.shelf")
  }

  @ViewBuilder private var stopRetry: some View {
    if room.runChats.contains(where: { $0.id == thread.chatId && $0.stopRetry != nil }) {
      StopRetryButton(composer: room.composer(forThread: thread.chatId, botId: bot.id),
                      connected: room.connection == .live && room.hasFreshSnapshot && scenePhase == .active)
    }
  }

  @ViewBuilder private var stopFeedback: some View {
    let hasRetry = room.runChats.contains(where: { $0.id == thread.chatId && $0.stopRetry != nil })
    if hasRetry || room.existingComposer(forThread: thread.chatId)?.hasStopFeedback == true {
      StopRetryFeedback(composer: room.composer(forThread: thread.chatId, botId: bot.id),
                        connected: room.connection == .live && room.hasFreshSnapshot && scenePhase == .active)
    }
  }

  private func shelfWords(_ group: String) -> some View {
    Text("Replies to \(bot.name) go through \(group).").font(Typography.meta).foregroundStyle(Palette.muted)
      .fixedSize(horizontal: false, vertical: true)
  }

  private func back(_ group: String) -> some View {
    Button("Back to \(group)") { dismiss() }
      .buttonStyle(.borderedProminent)
      .tint(Palette.primary)
      .accessibilityIdentifier("thread.back")
  }
}

extension RoomStore {
  func landOnWaiting(_ place: RoomSelection) {
    switch place {
    case .bot(let id): waitingThread = openWaiting(botId: id)
    case .group(let id): groups.openWaiting(id)
    }
  }
}

struct OpensWaiting: ViewModifier {
  let bot: RosterBot
  let room: RoomStore
  @State private var thread: WaitingThread?
  @Environment(\.scenePhase) private var scenePhase

  private struct Wanted: Equatable { let botId: String; let thread: WaitingThread? }
  private struct SeenKey: Equatable { let chatId: String?; let run: String?; let jobs: Int; let active: Bool; let context: String? }
  private var seen: SeenKey {
    let chatId = room.chatIds[bot.id]
    return SeenKey(chatId: chatId, run: room.runChats.first { $0.id == chatId }?.lastRunId, jobs: room.attention.snapshot?.items.count ?? 0,
                   active: scenePhase == .active, context: room.attention.context)
  }

  func body(content: Content) -> some View {
    content
      .onChange(of: bot.id) { thread = nil }
      .onChange(of: Wanted(botId: bot.id, thread: room.waitingThread), initial: true) { _, wanted in
        guard let next = wanted.thread, next.botId == wanted.botId else { return }
        room.waitingThread = nil
        thread = next
      }
      .task(id: seen) {
        if scenePhase == .active, let chatId = room.chatIds[bot.id] { await room.attention.seeFailures(chatId: chatId, chats: room.runChats) }
      }
      .sheet(item: $thread) { WaitingThreadSheet(thread: $0, bot: bot, room: room, title: Copy.handoffTitle(bot.name)) }
  }
}
