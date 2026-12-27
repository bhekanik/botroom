import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct GroupTranscriptList: View {
  let store: GroupConversationStore
  let directory: GroupRoomStore
  let calendar: Calendar
  let live: Bool
  let interactions: MessageInteractionStore?
  let room: RoomStore
  let showDetails: (String) -> Void
  let showSaw: (String) -> Void
  var review: (GroupConversation.Status) -> Void = { _ in }
  let listen: (GroupConversationItem, TranscriptMessage) -> Void
  var isReading: (GroupConversationItem) -> Bool = { _ in false }
  private var bots: [RosterBot] { directory.bots }
  @State private var visit = UUID()
  @State private var newBelow = false
  @State private var place = ScrollPlace(nearTop: false, nearBottom: true, farFromBottom: false)
  @State private var jumpRequest = 0
  @ReducedMotion private var reduced
  #if os(macOS)
  @State private var rendered: GroupConversation?
  @State private var position = ScrollPosition(idType: String.self)
  @State private var placement = MacTranscriptPosition()
  @State private var phase: ScrollPhase = .idle
  @State private var layout = 0
  @State private var endHold: UUID?
  @State private var visibilityCheck: UUID?
  #else
  @AppStorage(AccentPreference.storageKey) private var accent = AccentPreference.bot
  @Environment(\.colorScheme) private var scheme
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.facesPaused) private var facesPaused
  @Environment(\.faceArrivalEpoch) private var arrivalEpoch
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.openURL) private var openURL
  #endif

  private var conversation: GroupConversation? {
    #if os(macOS)
    rendered ?? store.conversation
    #else
    store.conversation
    #endif
  }
  private var items: [GroupConversationItem] { conversation?.items ?? [] }
  private var rows: [TranscriptRow] {
    TranscriptRow.rows(items.map {
      TranscriptMessage(id: $0.id, entryId: $0.id, speaker: $0.kind == .bot ? .bot : .person,
                        text: $0.body, date: Date(timeIntervalSince1970: $0.at / 1000))
    }, calendar: calendar)
  }

  var body: some View {
    viewport
      .overlay(alignment: .bottomTrailing) {
        Group {
          if place.farFromBottom {
            JumpToLatest(newBelow: newBelow, action: jump)
              .padding(.trailing, 16).padding(.bottom, 12)
              .transition(reduced ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
          }
        }
        .animation(reduced ? nil : TactileMotion.snappy, value: place.farFromBottom)
      }
      .overlay {
        if store.conversation == nil {
          switch store.phase {
          case .failed:
            VStack(spacing: 10) {
              Text("Could not read this group.").font(Typography.body).foregroundStyle(Palette.muted)
              Button(Copy.tryAgain) { Task { await store.open() } }.buttonStyle(.plain).foregroundStyle(Palette.primary)
            }
          case .missing: Text("This group is no longer available.").font(Typography.body).foregroundStyle(Palette.muted)
          case .idle, .loading: Text("Reading messages…").font(Typography.caption).foregroundStyle(Palette.muted)
          case .loaded: EmptyView()
          }
        } else if store.conversation?.entryIds.isEmpty == true {
          Text("Say something to the group.").font(Typography.body).foregroundStyle(Palette.muted)
        }
      }
      .task { await store.open(); await readInteractions() }
      .task(id: interactionReadKey) { await readInteractions() }
      .safeAreaInset(edge: .top, spacing: 0) {
        if let interactions, let error = interactions.error {
          HStack(spacing: 12) {
            Text(error).font(Typography.caption).foregroundStyle(Palette.destructive)
            if interactions.pending != nil {
              Button(Copy.tryAgain) { Task { await interactions.retry() } }.disabled(interactions.busy || !live)
              Button("Discard") { Task { await interactions.discardPending() } }
                .foregroundStyle(Palette.muted)
                .disabled(interactions.busy)
            } else {
              DismissCross(identifier: "group.reaction.dismiss") { interactions.dismissError() }
            }
          }.padding(8)
        }
      }
      .onAppear { store.begin(visit) }
      .onDisappear { store.leave(visit) }
      .accessibilityIdentifier("group.transcript")
  }

  @ViewBuilder private var viewport: some View {
    #if os(iOS)
    let byId = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) })
    let display = (conversation?.window?.hasEarlier == true ? [TranscriptCollectionItem.earlier(store.loadingEarlier)] : [])
      + rows.compactMap { row -> TranscriptCollectionItem? in
        switch row {
        case .day: return .row(row)
        case .work, .card: return nil
        case .message(let message): return byId[message.id].map(TranscriptCollectionItem.group)
        }
      } + [.status]
    let singleBotIds = directory.summaries.first(where: { $0.id == store.groupId })?.bots ?? []
    let singleBot = singleBotIds.count == 1 ? bots.first { $0.id == singleBotIds.first } : nil
    TranscriptCollection(items: display, bot: singleBot ?? RosterBot(id: store.groupId, name: conversation?.group.name ?? ""), live: live,
      working: !(conversation?.status.isEmpty ?? true),
      controls: .init(hasComposer: false, stopping: false, awaitingReply: false, hasDraft: !store.draft.isEmpty, stopDisabled: true, retry: [:]),
      scheme: scheme, accent: accent, typeSize: typeSize, calendar: calendar, reduced: reduced, facesPaused: facesPaused,
      arrivalEpoch: arrivalEpoch, scenePhase: scenePhase, jumpRequest: jumpRequest, openURL: openURL,
      replyAction: store.pending == nil && !store.isSending && directory.summaries.first(where: { $0.id == store.groupId })?.archived == false ? { item in
        guard case .group(let message) = item else { return }
        Haptics.play(.detent)
        store.reply(to: message, authorName: message.botId.flatMap { id in bots.first { $0.id == id }?.name })
      } : nil,
      conversationRevealRevision: store.revealRevision, conversationRevealedMessage: store.revealedMessage,
      initialAnchor: store.readingAnchor, initialOffset: store.readingAnchorOffset,
      content: { item in
        switch item {
        case .earlier(let loading): AnyView(LoadEarlierRow(loading: loading) { Task { await store.loadEarlier() } })
        case .group(let message): AnyView(messageRow(message))
        case .row(let row): AnyView(rowContent(row))
        case .status: AnyView(status)
        default: AnyView(EmptyView())
        }
      }, changed: updatePlace, anchorChanged: { store.readingAnchor = $0; store.readingAnchorOffset = $1 })
      .onChange(of: store.conversation) { old, next in
        if !place.nearBottom, old?.items.last?.id != next?.items.last?.id { newBelow = true }
      }
    #else
    ScrollView {
      LazyVStack(spacing: 16) {
        if conversation?.window?.hasEarlier == true {
          LoadEarlierRow(loading: store.loadingEarlier) { Task { await store.loadEarlier() } }.id("earlier")
        }
        ForEach(rows) { row in
          rowContent(row)
            .modifier(TranscriptRowPlace { frame, owner in
              if case .message = row { placement.report(row.id, frame: frame, owner: owner); updatePosition() }
            } forget: { placement.forget(row.id, owner: $0) })
            .id(row.id)
        }
        status
        Color.clear.frame(height: 1).id("bottom")
      }
      .scrollTargetLayout().padding(.horizontal, ConversationAppearance.gutter).padding(.vertical, 12)
      .frame(maxWidth: ConversationAppearance.width).frame(maxWidth: .infinity)
    }
    .id(layout)
    .scrollPosition($position, anchor: .top)
    .defaultScrollAnchor(store.readingAnchor == nil ? .bottom : .top, for: .initialOffset)
    .defaultScrollAnchor(place.nearBottom ? .bottom : nil, for: .sizeChanges)
    .defaultScrollAnchor(.bottom, for: .alignment)
    .scrollDismissesKeyboard(.interactively)
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { placement.viewport = $0; updatePosition() }
    .onScrollPhaseChange { _, next in
      phase = next
      if next == .tracking || next == .interacting || next == .decelerating { endHold = nil; visibilityCheck = nil; placement.cancelRestoration(); requestEarlier() }
      if next == .idle { publish(store.conversation); ensureVisibleAfterUpdate() }
    }
    .onScrollGeometryChange(for: ScrollPlace.self) { geometry in
      let below = geometry.contentSize.height - geometry.visibleRect.maxY + geometry.contentInsets.bottom
      guard geometry.containerSize.height > 0 else {
        return ScrollPlace(nearTop: false, nearBottom: true, farFromBottom: false, laidOut: false)
      }
      return ScrollPlace(nearTop: geometry.contentOffset.y + geometry.contentInsets.top < geometry.containerSize.height,
                         nearBottom: below < 80, farFromBottom: below > geometry.containerSize.height, containerSize: geometry.containerSize)
    } action: { old, next in
      guard next.laidOut else { return }
      if old.laidOut, old.containerSize != next.containerSize, place.nearBottom { holdEnd() }
      guard endHold == nil else { return }
      updatePlace(next); placement.nearTop = next.nearTop
    }
    .onChange(of: store.conversation) { old, next in
      if !prepends(next) || phase == .idle { publish(next) }
      if place.nearBottom { holdEnd() }
      else if old?.items.last?.id != next?.items.last?.id { newBelow = true }
      ensureVisibleAfterUpdate()
    }
    .onChange(of: store.revealRevision) { _, _ in
      guard let id = store.revealedMessage else { return }
      placement.cancelRestoration(); place.nearBottom = false
      hold { position.scrollTo(id: id, anchor: .center) }
    }
    .onAppear {
      rendered = store.conversation; placement.start()
      if let id = store.readingAnchor {
        placement.restore(id: id, offset: store.readingAnchorOffset)
        position.scrollTo(id: id, anchor: .top)
        place.nearBottom = false
      }
      updatePosition()
    }
    .onDisappear {
      if store.isVisited(by: visit) {
        store.readingAnchor = placement.saved?.id; store.readingAnchorOffset = Double(placement.saved?.offset ?? 0)
      }
      endHold = nil
      visibilityCheck = nil
      placement.stop()
    }
    #endif
  }

  private func messageRow(_ item: GroupConversationItem) -> some View {
    GroupMessageRow(item: item, directory: directory, store: store, interactions: interactions, room: room, retry: retry(for: item),
                    live: live && directory.fresh, showDetails: showDetails, showSaw: showSaw, listen: listen, isReading: isReading)
  }

  private func retry(for item: GroupConversationItem) -> GroupConversation.Retry? {
    guard item.failed != nil, let botId = item.botId, let conversation = store.conversation,
          conversation.window?.hasLater != true, conversation.items.last(where: { $0.kind == .bot && $0.botId == botId })?.id == item.id else { return nil }
    return conversation.retry.first { $0.botId == botId }
  }

  private var interactionReadKey: String {
    let ids = (store.conversation?.items ?? [])
      .filter { $0.kind != .system && !$0.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
      .map(\.id)
    return String(room.messageInteractionRevision) + "|" + ids.joined(separator: "|")
  }

  private func readInteractions() async {
    guard let interactions else { return }
    await interactions.read((store.conversation?.items ?? []).filter { $0.kind != .system && !$0.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
      .map { MessageReference(entryId: $0.id, messageIndex: 0) })
  }

  @ViewBuilder private func rowContent(_ row: TranscriptRow) -> some View {
    switch row {
    case .day(let date, _):
      Text(DayCaption.text(date, calendar: calendar)).font(Typography.caption).foregroundStyle(Palette.muted)
        .frame(maxWidth: .infinity).padding(.vertical, 8)
    case .work, .card:
      EmptyView()
    case .message(let message):
      if let item = items.first(where: { $0.id == message.id }) { messageRow(item) }
    }
  }

  private var status: some View {
    GroupStatusRows(status: conversation?.status ?? [], queued: conversation?.queued ?? [], bots: bots, review: review)
  }

  private func updatePlace(_ next: ScrollPlace) {
    place = next
    if next.nearBottom { newBelow = false }
    if next.nearTop { requestEarlier() }
  }
  private func requestEarlier() {
    #if os(macOS)
    guard placement.canLoadEarlier else { return }
    #endif
    if store.conversation?.window?.hasEarlier == true, !store.loadingEarlier { Task { await store.loadEarlier() } }
  }
  private func jump() {
    newBelow = false
    #if os(iOS)
    jumpRequest += 1
    #else
    endHold = nil; placement.cancelRestoration(); place.nearBottom = true
    if placement.isBlankViewport(hasContent: !items.isEmpty) { layOutAgain() }
    withAnimation(reduced ? nil : .easeOut(duration: 0.24)) { position.scrollTo(edge: .bottom) }
    ensureVisibleAfterUpdate()
    #endif
  }
  #if os(macOS)
  private func layOutAgain() {
    layout &+= 1
    placement.clearRows()
  }
  private func holdEnd() { hold { position.scrollTo(edge: .bottom) } }
  private func hold(_ move: @escaping @MainActor () -> Void) {
    let hold = UUID()
    endHold = hold
    Task {
      for _ in 0..<10 {
        move()
        try? await Task.sleep(for: .milliseconds(50))
        guard endHold == hold else { return }
      }
      if placement.isBlankViewport(hasContent: !items.isEmpty) {
        layOutAgain()
        position.scrollTo(edge: .bottom)
      }
      endHold = nil
    }
  }
  private func ensureVisibleAfterUpdate() {
    let token = UUID()
    visibilityCheck = token
    Task {
      for delay in [180, 320] {
        try? await Task.sleep(for: .milliseconds(delay))
        guard visibilityCheck == token else { return }
        guard phase == .idle, endHold == nil else { continue }
        guard placement.isBlankViewport(hasContent: !items.isEmpty) else {
          visibilityCheck = nil
          return
        }
        let saved = placement.saved
        layOutAgain()
        if place.nearBottom {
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
  private func updatePosition() {
    placement.layoutChanged(followingBottom: { place.nearBottom }, userScrolling: { phase == .tracking || phase == .interacting || phase == .decelerating }) {
      position.scrollTo(id: $0, anchor: $1)
    }
  }
  private func prepends(_ next: GroupConversation?) -> Bool {
    guard let first = rendered?.items.first, let index = next?.items.firstIndex(where: { $0.id == first.id }) else { return false }
    return index > 0
  }
  private func publish(_ next: GroupConversation?) {
    guard rendered != next else { return }
    let anchor = prepends(next) ? placement.position() : nil
    rendered = next
    if let anchor { position = anchor }
  }
  #endif
}
