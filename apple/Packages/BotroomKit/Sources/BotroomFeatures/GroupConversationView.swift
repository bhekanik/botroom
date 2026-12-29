import BotroomCore
import BotroomDesign
import SwiftUI

struct GroupConversationView: View {
  let group: GroupSummary
  let room: RoomStore
  var account: AccountStore? = nil
  @State private var ownPlayer = MessageReadAloud()
  @State private var review: WaitingThread?
  @Environment(MessageReadAloud.self) private var sharedPlayer: MessageReadAloud?
  @State private var details: String?
  @State private var saw: WhatBotSawSelection?
  @State private var panel = false
  #if os(macOS)
  @Environment(\.hostedGroupPanel) private var hostedGroupPanel
  #endif
  @Environment(\.calendar) private var calendar
  @Environment(\.locale) private var locale
  @Environment(\.scenePhase) private var scenePhase
  private var player: MessageReadAloud { sharedPlayer ?? ownPlayer }
  private var title: String { group.title { id in room.groups.bots.first { $0.id == id }?.name ?? "A bot" } }
  private var workspaceCalendar: Calendar {
    var value = calendar; value.locale = locale
    if let zone = room.timeZone { value.timeZone = zone }
    return value
  }

  var body: some View {
    Group {
      if let store = room.groups.conversation(for: group.id) {
        GroupTranscriptList(store: store, directory: room.groups, calendar: workspaceCalendar, live: room.isStreaming,
          interactions: room.groups.interactions(for: group.id), room: room, showDetails: { details = $0 },
          showSaw: { saw = WhatBotSawSelection(id: $0) }, review: { review = WaitingThread(botId: $0.botId, chatId: $0.chatId) },
          listen: { item, message in
            guard let chatId = item.chatId else { return }
            player.toggle(speechId(item), markdown: message.text, title: room.groups.bots.first { $0.id == item.botId }?.name ?? "A bot", room: room, chatId: chatId)
          }, isReading: { player.isReading(speechId($0)) })
          .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
              #if os(iOS)
              ConnectionLine(store: account, room: room)
              #endif
              if let mention = room.attention.snapshot?.items.first(where: { $0.groupId == group.id && $0.dismissalTarget != nil }) {
                HStack {
                  Text(mention.title + " asked for you").font(Typography.meta)
                  DismissReminder(row: mention, room: room).id(mention.id)
                }.padding(8)
              }
              GroupNotice(group: group, bots: room.groups.bots, changes: room.groups.changes(for: group.id), connected: connected)
              if store.cacheWriteFailed || room.groups.cacheWriteFailed {
                Text(Copy.conversationCacheFailed).font(Typography.caption).foregroundStyle(Palette.muted).padding(8)
              }
            }
          }
          .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
            ForEach(room.runChats.filter { chat in
              guard chat.groupId == group.id else { return false }
              return chat.stopRetry != nil || room.existingComposer(forThread: chat.id)?.hasStopFeedback == true
            }, id: \.id) { chat in
              let composer = room.composer(forThread: chat.id, botId: chat.botId)
              if composer.stopRetry != nil || composer.hasStopFeedback {
                VStack(alignment: .leading, spacing: 4) {
                  HStack(spacing: 8) {
                    let botName = room.groups.bots.first { $0.id == chat.botId }?.name ?? "A bot"
                    Text(botName).font(Typography.caption)
                    StopRetryButton(
                      composer: composer,
                      connected: connected,
                      botName: botName,
                      accessibilityId: "group.stopRetry.\(chat.botId)"
                    )
                    Spacer(minLength: 4)
                    Button(Copy.open) { review = WaitingThread(botId: chat.botId, chatId: chat.id) }
                      .buttonStyle(.bordered)
                      .font(Typography.caption)
                      .accessibilityIdentifier("group.stopRetry.openThread.\(chat.botId)")
                  }
                  StopRetryFeedback(composer: composer, connected: connected)
                }
                .padding(.horizontal, 16).padding(.vertical, 6)
              }
            }
            MessagePlaybackBar(player: player)
            GroupComposer(store: store, group: group, bots: room.groups.bots,
                          connected: connected, room: room)
            }
            .background { ConversationComposerBackground() }
          }
          .onChange(of: scenePhase) { _, phase in
            if phase != .active { store.flushDraft() } else { Task { await store.open() } }
          }
          .modifier(VoiceModeVisit(store: room.voicePreferences.voiceMode, target: .group(group.id, title: title, store: store, room: room, player: player),
                                   feed: VoiceFeed(group: store), player: player))
          #if os(macOS)
          .voiceModeCommand(room.voicePreferences.voiceMode, key: "group:\(group.id)", dictation: room.voicePreferences.dictation)
          #endif
      } else {
        ContentUnavailableView("Group unavailable", systemImage: "person.2", description: Text("You no longer have access to this group."))
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity).background(Palette.background)
    .onDisappear { ownPlayer.stop() }
    .onChange(of: room.groups.review, initial: true) { _, wanted in
      guard let wanted, group.bots.contains(wanted.botId) else { return }
      room.groups.review = nil
      review = wanted
    }
    .task(id: ReadKey(through: room.groups.conversation(for: group.id)?.conversation?.readThrough, unread: group.unread, signal: group.roster?.signal, active: scenePhase == .active)) {
      if scenePhase == .active { await room.groups.markRead(group.id) }
    }
    .sheet(isPresented: Binding(get: { details != nil }, set: { if !$0 { details = nil } })) {
      if let details { RunDetailsView(runId: details, model: nil, room: room, bot: room.groups.bots.first ?? RosterBot(id: group.id, name: title)) }
    }
    .sheet(item: $saw) { WhatBotSawSheet(groupId: group.id, runId: $0.id, room: room, calendar: workspaceCalendar) }
    .sheet(item: $review) { row in
      let bot = room.groups.bots.first { $0.id == row.botId } ?? RosterBot(id: row.botId, name: "A bot")
      WaitingThreadSheet(thread: row, bot: bot, room: room, title: "\(bot.name) in \(title)", groupTitle: title)
    }
    .groupPanel(group, room: room, isPresented: activePanelBinding)
    .navigationTitle("")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .toolbar {
      ToolbarItem(placement: .principal) {
        Button {
          Haptics.play(.tap)
          activePanelBinding.wrappedValue = true
        } label: {
          HStack(spacing: 8) {
            GroupFaces(group: group, bots: room.groups.bots, size: 32)
            VStack(alignment: .leading, spacing: headerSpacing) {
              Text(title).font(ConversationAppearance.header).lineLimit(1)
              Text(GroupWords.count(group)).font(Typography.caption).foregroundStyle(Palette.muted).lineLimit(1)
            }
          }
          #if os(macOS)
          .padding(.leading, 6).padding(.trailing, 12)
          .frame(minHeight: 36)
          #else
          .padding(.horizontal, 12)
          .frame(minHeight: 38)
          .modifier(FacePillMaterial())
          #endif
          .foregroundStyle(Palette.foreground).contentShape(Rectangle())
        }
        .buttonStyle(TactilePressStyle(scale: 0.96, pressedOpacity: 0.9, hoverCornerRadius: 16))
        .accessibilityLabel("\(title): people, bots and settings")
        .accessibilityIdentifier("group.header")
      }
    }
  }

  private var activePanelBinding: Binding<Bool> {
    #if os(macOS)
    hostedGroupPanel ?? $panel
    #else
    $panel
    #endif
  }

  private var headerSpacing: CGFloat {
    #if os(macOS)
    -2
    #else
    2
    #endif
  }

  private struct ReadKey: Equatable { let through: Int?; let unread: Int; let signal: RosterSignal?; let active: Bool }

  private func speechId(_ item: GroupConversationItem) -> String { "group:\(item.id)" }

  private var connected: Bool { room.connection == .live && room.groups.fresh && scenePhase == .active }
}

struct GroupMessageRow: View {
  let item: GroupConversationItem
  let directory: GroupRoomStore
  let store: GroupConversationStore
  let interactions: MessageInteractionStore?
  @State private var copies = MessageCopyFeedback()
  let room: RoomStore
  let retry: GroupConversation.Retry?
  let live: Bool
  let showDetails: (String) -> Void
  let showSaw: (String) -> Void
  let listen: (GroupConversationItem, TranscriptMessage) -> Void
  var isReading: (GroupConversationItem) -> Bool = { _ in false }
  private var bots: [RosterBot] { directory.bots }
  @Environment(\.conversationFont) private var conversationFont
  @Environment(\.colorScheme) private var colorScheme
  @AppStorage(AccentPreference.storageKey) private var accent = AccentPreference.bot
  private var bot: RosterBot? { bots.first { $0.id == item.botId } }
  private var singleGroupBot: RosterBot? {
    let ids = directory.summaries.first(where: { $0.id == store.groupId })?.bots ?? []
    guard ids.count == 1, let id = ids.first else { return nil }
    return bots.first { $0.id == id } ?? RosterBot(id: id, name: "A bot")
  }

  private var message: TranscriptMessage {
    TranscriptMessage(id: item.id, entryId: item.id, speaker: item.kind == .bot ? .bot : .person, text: item.body,
      failure: item.failure?.text ?? item.failed, runId: item.runId, reference: MessageReference(entryId: item.id, messageIndex: 0), replyTo: item.replyTo)
  }

  private var failure: some View {
    Text("\(Text(Copy.couldntFinish).fontWeight(.medium).foregroundStyle(Palette.destructive))\(Text(" · ").foregroundStyle(Palette.muted))\(item.failure?.text ?? item.failed ?? "")")
      .font(conversationFont).frame(maxWidth: .infinity, alignment: .leading)
  }

  var body: some View {
    Group {
      if item.kind == .system {
        Text(item.body).font(Typography.caption).foregroundStyle(Palette.muted)
          .multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.vertical, 10)
      } else {
        VStack(alignment: item.you ? .trailing : .leading, spacing: 6) {
          if !item.you {
            HStack(spacing: 6) {
              if let bot { RosterFace(bot: bot, size: 20) }
              Text(item.kind == .bot ? bot?.name ?? "A bot" : item.authorName ?? "Someone")
                .font(Typography.caption).foregroundStyle(Palette.muted)
            }
          }
          if item.kind == .bot, let quote = item.replyTo {
            MessageQuotePreview(quote: quote, botName: bot?.name ?? "A bot") { Task { await store.jump(to: quote.target.entryId) } }
          }
          HStack(spacing: 0) {
            if item.you { Spacer(minLength: 56) }
            if item.kind == .bot {
              if item.failed == nil { MessageText(markdown: item.body).frame(maxWidth: .infinity, alignment: .leading) }
              else { failure }
            } else {
              let style = item.you ? PersonBubbleStyle.resolve(bot: singleGroupBot, accent: accent, scheme: colorScheme) : nil
              VStack(alignment: .leading, spacing: 6) {
                if let quote = item.replyTo {
                  MessageQuotePreview(
                    quote: quote,
                    botName: singleGroupBot?.name ?? "A bot",
                    foreground: style?.tinted == true ? style?.foreground : nil
                  ) { Task { await store.jump(to: quote.target.entryId) } }
                }
                Text(item.body).font(conversationFont).textSelection(.enabled)
                  .lineSpacing(4)
                  .foregroundStyle(style?.foreground ?? Palette.foreground)
                  .tint(style?.tinted == true ? style!.foreground : Palette.primary)
              }
                .padding(.horizontal, 16).padding(.vertical, 12)
                .background(style?.background ?? Palette.card, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay {
                  if let edge = style?.edge {
                    RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(edge, lineWidth: 1)
                  }
                }
            }
            if !item.you && item.kind != .bot { Spacer(minLength: 40) }
          }
          if item.failure != nil, item.botId != nil, item.chatId != nil, retry != nil {
            GroupFailureActions(retry: retry, room: room, retries: directory.retries(for: store.groupId), connected: live)
          }
          if let waiting = item.waitingOn, !waiting.isEmpty {
            Text("Waiting on \(waiting.joined(separator: " and ")).").font(Typography.caption).foregroundStyle(Palette.muted)
          }
          MessageQuickActions(message: message, store: interactions, copies: copies, reply: {
            Haptics.play(.tap)
            store.reply(to: item, authorName: bot?.name)
          }, details: { if let id = item.runId { showDetails(id) } },
            listen: item.kind == .bot && item.chatId != nil ? { listen(item, message) } : nil,
            isReading: { isReading(item) },
            listenBlocked: room.voicePreferences.voiceMode.active,
            showsDetails: item.runId != nil, saw: item.windowed == true ? item.runId.map { run in { showSaw(run) } } : nil, writable: directory.summaries.first(where: { $0.id == store.groupId })?.archived == false,
            canReact: !item.you,
            replyLocked: store.pending != nil || store.isSending, trailing: item.you)
          if !item.addressed.isEmpty {
            Text("To " + item.addressed.map { id in bots.first { $0.id == id }?.name ?? "A bot" }.joined(separator: ", "))
              .font(Typography.caption).foregroundStyle(Palette.muted)
          }
        }
        .frame(maxWidth: .infinity, alignment: item.you ? .trailing : .leading)
      }
    }
    .accessibilityIdentifier("group.message.\(item.id)")
    .messageContextMenu {
      if item.kind != .system {
        Button(Copy.copyMessage, systemImage: "doc.on.doc") { copies.copy(message) }
        ShareLink(item: item.failure?.text ?? item.failed ?? item.body) {
          Label("Share", systemImage: "square.and.arrow.up")
        }
        Button("Reply", systemImage: "arrowshape.turn.up.left") {
          Haptics.play(.tap)
          store.reply(to: item, authorName: bot?.name)
        }
        .disabled(store.pending != nil || store.isSending || directory.summaries.first(where: { $0.id == store.groupId })?.archived == true)
        if item.kind == .bot, item.failed == nil, item.chatId != nil {
          Button(isReading(item) ? "Stop reading" : "Read aloud", systemImage: isReading(item) ? "stop.fill" : "speaker.wave.2") {
            listen(item, message)
          }
        }
      }
    }
  }
}
