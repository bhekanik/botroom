import BotroomCore
import BotroomFaceStills
import SwiftUI

struct NotificationsBridge: ViewModifier {
  let room: RoomStore?
  @Binding var selection: RoomSelection?
  @Binding var path: [RoomSelection]
  @Environment(NotificationCoordinator.self) private var notifications: NotificationCoordinator?
  @Environment(\.scenePhase) private var scenePhase

  @State private var landing: Landing?

  struct Landing: Equatable { let botId: String; let chatId: String; let anchor: ConversationAnchor }
  struct Waiting: Equatable {
    let count: Int?
    let bots: Set<String>
    let activeCards: Set<String>?
    let unreadChats: Set<String>?
  }
  struct LinkTrigger: Equatable {
    let link: DeepLink?
    let roomLoaded: Bool
    let botCount: Int
  }

  func body(content: Content) -> some View {
    content
      .task {
        bindPrefetch()
        await notifications?.refresh()
      }
      .onChange(of: room.map(ObjectIdentifier.init)) { _, _ in
        bindPrefetch()
      }
      .onChange(of: scenePhase) { _, phase in
        if phase == .active { Task { await notifications?.refresh() } }
      }
      .onChange(of: waiting, initial: true) { _, now in
        Task {
          await notifications?.roomChanged(
            attentionCount: now.count,
            waitingBots: now.bots,
            activeCards: now.activeCards,
            unreadChats: now.unreadChats
          )
        }
      }
      .onChange(of: linkTrigger, initial: true) { _, trigger in
        guard let link = trigger.link else { return }
        if consume(link) {
          notifications?.pendingLink = nil
          notifications?.pendingNotification = nil
        }
      }
      .onChange(of: landsNow, initial: true) { _, ready in
        guard ready, let landing else { return }
        room?.arrive(botId: landing.botId, at: landing.anchor)
        self.landing = nil
      }
      .onChange(of: openBot, initial: true) { _, botId in
        notifications?.visibleBotId = botId
        notifications?.visibleChatId = botId.flatMap { room?.chatIds[$0] }
      }
      .onChange(of: openChatId, initial: true) { _, chatId in
        notifications?.visibleChatId = chatId
      }
      #if DEBUG
      .onChange(of: notifications?.permission) { _, permission in
        if permission == .granted, let room { FaceNotificationCheck.postIfAsked(bots: room.bots) }
      }
      #endif
      .task(id: stillsKey) {
        guard notifications != nil, let room, room.hasLoaded else { return }
        NotificationFaceStills.sync(room.bots, partition: room.profile.partition)
      }
      #if os(macOS)
      .task(id: PresenceKey(room: room.map(ObjectIdentifier.init), presence: notifications?.macPresence.presence)) {
        await room?.setPresence(notifications?.macPresence.presence)
      }
      #endif
  }

  private func bindPrefetch() {
    let target = room
    notifications?.onPrefetch = { [weak target] link in target?.prefetch(link: link) }
    notifications?.onPrefetchPayload = { [weak target] payload in target?.prefetch(payload: payload) }
  }

  private func consume(_ link: DeepLink) -> Bool {
    guard let room else { return false }
    if let payload = notifications?.pendingNotification {
      room.prefetch(payload: payload)
    } else {
      room.prefetch(link: link)
    }
    if case .group(let id, let entry) = link {
      if !room.groups.loaded && !room.groups.summaries.contains(where: { $0.id == id }) { return false }
      if entry == nil { room.landOnWaiting(.group(id)) }
      openGroup(id)
      if let entry { room.groups.conversation(for: id)?.land(on: entry) }
      return true
    }
    if case .conversation(let botId, let chatId, _) = link, let group = room.runChats.first(where: { $0.id == chatId })?.groupId {
      room.groups.review = WaitingThread(botId: botId, chatId: chatId)
      openGroup(group)
      return true
    }
    if let botId = link.botId {
      if !room.bots.contains(where: { $0.id == botId }) {
        return room.hasLoaded && room.hasFreshSnapshot
      }
      if case .bot = link { room.landOnWaiting(.bot(botId)) }
      #if os(iOS)
      path = [.bot(botId)]
      #else
      selection = .bot(botId)
      #endif
      if case .conversation(_, let chatId, _) = link, let chat = room.runChats.first(where: { $0.id == chatId }), chat.kind != "desk", room.chatIds[botId] != chatId {
        room.waitingThread = WaitingThread(botId: botId, chatId: chatId)
      } else if case .conversation(_, let chatId, let card?) = link {
        if let anchor = ConversationAnchor(card: card) {
          if room.chatIds[botId] == chatId {
            room.arrive(botId: botId, at: anchor)
            landing = nil
          } else {
            landing = Landing(botId: botId, chatId: chatId, anchor: anchor)
          }
        }
      } else if case .conversation(_, let chatId, nil) = link {
        let conversation = room.conversation(chatId: chatId)
        room.opensAtLatestWhenUnread(conversation)
        conversation.followTail(immediate: true)
        Task { await room.cards(chatId: chatId).refresh() }
      }
      return true
    }
    return true
  }

  private func openGroup(_ id: String) {
    #if os(iOS)
    path = [.group(id)]
    #else
    selection = .group(id)
    #endif
  }

  private var linkTrigger: LinkTrigger {
    LinkTrigger(link: notifications?.pendingLink, roomLoaded: room?.hasLoaded == true && room?.hasFreshSnapshot == true, botCount: room?.bots.count ?? 0)
  }

  private var landsNow: Bool { landing.map { room?.chatIds[$0.botId] == $0.chatId } ?? false }

  private var openBot: String? {
    #if os(iOS)
    let shown = path.last
    #else
    let shown = selection
    #endif
    if case .bot(let botId) = shown { return botId }
    return nil
  }

  private var openChatId: String? {
    openBot.flatMap { room?.chatIds[$0] }
  }

  private var waiting: Waiting {
    Waiting(
      count: room?.attentionCount,
      bots: room?.attention.snapshot?.waitingBots ?? [],
      activeCards: room?.attention.snapshot?.activeCards,
      unreadChats: room?.attention.snapshot?.unreadChats
    )
  }

  private var stillsKey: StillsKey {
    StillsKey(partition: room?.profile.partition, loaded: room?.hasLoaded == true, faces: NotificationFaceStills.faces(for: room?.bots ?? []))
  }

  struct StillsKey: Equatable { let partition: String?; let loaded: Bool; let faces: [FaceStillStore.Face] }
  struct PresenceKey: Equatable { let room: ObjectIdentifier?; let presence: StreamPresence? }
}

extension View {
  func notificationsBridge(room: RoomStore?, selection: Binding<RoomSelection?>, path: Binding<[RoomSelection]>) -> some View {
    modifier(NotificationsBridge(room: room, selection: selection, path: path))
  }
}
