import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
#if os(macOS)
import AppKit
#endif

struct GroupComposer: View {
  @Bindable var store: GroupConversationStore
  let group: GroupSummary
  let bots: [RosterBot]
  let connected: Bool
  var room: RoomStore? = nil
  @State private var choosing = false
  @State private var selection: TextSelection?
  @State private var activeMention = 0
  @State private var dismissedMention: String?
  @State private var sendPulse = 0
  @FocusState private var focused: Bool
  @Environment(\.conversationFont) private var conversationFont
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceTransparency) private var systemReduceTransparency
  @AppStorage(AccentPreference.storageKey) private var accent = AccentPreference.bot
  @ReducedMotion private var reduceMotion
  private var reduceTransparency: Bool {
    #if DEBUG
    systemReduceTransparency || ProcessInfo.processInfo.arguments.contains("--group-reduce-transparency")
    #else
    systemReduceTransparency
    #endif
  }
  private var editable: Bool { store.pending == nil && !store.isSending && !group.archived }
  private var recipients: String {
    let names = store.addressed.map { id in bots.first { $0.id == id }?.name ?? "A bot" }
    if names.count > 1 { return "\(names[0]) +\(names.count - 1)" }
    return names.first ?? "People only"
  }

  private var dictation: (store: DictationStore, draft: DictationDraft)? {
    room.map { ($0.voicePreferences.dictation, DictationDraft(store, $0)) }
  }
  private var voiceKey: String { "group:\(store.groupId)" }
  private var voiceSlot: Bool { editable && store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  private var dictating: Bool { room?.voicePreferences.dictation.blocksSend(DictationDraft.key(store.groupId)) ?? false }
  private var sendable: Bool { connected && store.canSend && !dictating }

  private var mention: GroupMention? {
    guard editable, focused else { return nil }
    let text = store.draft
    var caret = text.endIndex
    if let selection, case .selection(let range) = selection.indices, range.upperBound <= text.endIndex { caret = range.upperBound }
    return GroupMention(text, caret: caret)
  }
  private var mentionBots: [RosterBot] {
    guard let mention, dismissedMention != mention.query else { return [] }
    return mention.matches(group.bots.compactMap { id in bots.first { $0.id == id } })
  }

  private func pick(_ bot: RosterBot) {
    guard let mention else { return }
    Haptics.play(.selection)
    let next = mention.inserted(bot.name, into: store.draft)
    store.draft = next.text
    selection = TextSelection(insertionPoint: next.caret)
    dismissedMention = GroupMention(next.text, caret: next.caret)?.query
    focused = true
  }

  var body: some View {
    let mentionBots = mentionBots
    VStack(alignment: .leading, spacing: 8) {
      if !mentionBots.isEmpty { GroupMentionMenu(matches: mentionBots, active: min(activeMention, mentionBots.count - 1), pick: pick) }
      if let problem = store.problem {
        Text(problem).font(Typography.caption).foregroundStyle(Palette.muted)
          .fixedSize(horizontal: false, vertical: true)
      }
      if let pending = store.pending, pending.state == .unknown || pending.state == .refused {
        HStack(spacing: 18) {
          Button(Copy.sendAgain) { Task { await store.sendAgain() } }.disabled(!connected || store.isSending)
          if pending.state == .refused { Button("Edit message") { store.editRefused() } }
        }.font(Typography.caption).buttonStyle(.plain).foregroundStyle(Palette.primary)
      }
      if store.isOverLimit {
        Text("Messages in groups can be up to 4,000 characters (\(store.draft.utf16.count.formatted()) / 4,000). Shorten this message to send it.")
          .font(Typography.caption)
          .foregroundStyle(Palette.destructive)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("group.composer.overLimit")
      }
      if group.archived {
        Text(GroupWords.tidied).font(Typography.caption).foregroundStyle(Palette.muted)
      } else {
        VStack(alignment: .leading, spacing: 4) {
          if let quote = store.replyTo {
            MessageQuotePreview(quote: quote, botName: "A bot", draft: true) {
              Haptics.play(.soft)
              store.cancelReply()
            }
              .padding(.horizontal, 8).disabled(!editable)
              .accessibilityIdentifier("group.composer.reply")
              .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
          }
          Button {
            Haptics.play(.tap)
            choosing = true
          } label: {
            HStack(spacing: 7) {
              Text("To").foregroundStyle(Palette.muted)
              Text(recipients).foregroundStyle(Palette.foreground).lineLimit(1)
              Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Palette.muted)
            }
            .font(Typography.caption).padding(.horizontal, 10).frame(minHeight: 36)
            .tactileHover(in: Capsule(), opacity: 0.72)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
          }
          .buttonStyle(TactilePressStyle(scale: 0.97, pressedOpacity: 0.88))
          .disabled(!editable)
          .accessibilityLabel("To: \(recipients)").accessibilityHint("Choose which bots to ask. Everyone in the group sees the message.")
          .accessibilityIdentifier("group.recipients")
          #if os(iOS)
          .sheet(isPresented: $choosing) { chooser.presentationDetents([.medium, .large]).presentationDragIndicator(.visible) }
          #else
          .popover(isPresented: $choosing, arrowEdge: .top) { chooser.frame(width: 320, height: 360) }
          #endif
          if let dictation, let room {
            VoiceModeBar(store: room.voicePreferences.voiceMode, key: voiceKey, title: group.name.isEmpty ? "the group" : group.name, address: room.profile.address)
            DictationBar(store: dictation.store, draft: dictation.draft, address: room.profile.address)
          }
          HStack(alignment: .bottom, spacing: 2) {
            TextField("Message group", text: $store.draft, selection: $selection, prompt: Text("Message group").foregroundStyle(Palette.muted), axis: .vertical)
              .font(conversationFont).lineLimit(1...6).textFieldStyle(.plain)
              .focused($focused).disabled(!editable).padding(.vertical, 10).padding(.leading, 12)
              .accessibilityIdentifier("group.composer.field")
              #if os(macOS)
              .onKeyPress(keys: [.return], phases: .down) { press in
                let editor = NSApp.keyWindow?.firstResponder as? NSTextView
                guard editor?.hasMarkedText() != true else { return .ignored }
                if !mentionBots.isEmpty, !press.modifiers.contains(.shift) { pick(mentionBots[min(activeMention, mentionBots.count - 1)]) }
                else if press.modifiers.contains(.shift) { editor?.insertNewlineIgnoringFieldEditor(nil) }
                else { send() }
                return .handled
              }
              .onKeyPress(keys: [.upArrow, .downArrow, .escape, .tab], phases: [.down, .repeat]) { press in
                guard !mentionBots.isEmpty, (NSApp.keyWindow?.firstResponder as? NSTextView)?.hasMarkedText() != true else { return .ignored }
                let index = min(activeMention, mentionBots.count - 1)
                switch press.key {
                case .upArrow: activeMention = (index - 1 + mentionBots.count) % mentionBots.count
                case .downArrow: activeMention = (index + 1) % mentionBots.count
                case .tab: pick(mentionBots[index])
                default: dismissedMention = mention?.query
                }
                return .handled
              }
              #endif
              .onChange(of: mention?.query) { activeMention = 0; if mention?.query != dismissedMention { dismissedMention = nil } }
            if let dictation, let room {
              DictationButton(store: dictation.store, draft: dictation.draft).disabled(!editable || room.voicePreferences.voiceMode.active)
              if voiceSlot {
                VoiceModeButton(store: room.voicePreferences.voiceMode, key: voiceKey, blocked: dictation.store.active)
                  .transition(reduceMotion ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
              }
            }
            if !voiceSlot || room == nil {
            let singleBot = group.bots.count == 1 ? bots.first { $0.id == group.bots.first } : nil
            let sendStyle = PersonBubbleStyle.resolve(bot: singleBot, accent: accent, scheme: colorScheme)
            let activeFill = sendStyle.tinted ? sendStyle.background : Palette.foreground
            let activeForeground = sendStyle.tinted ? sendStyle.foreground : Palette.background
            Button(action: send) {
              Image(systemName: "arrow.up").font(.system(size: 17, weight: .semibold)).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 36, hoverOpacity: 0))
            .foregroundStyle(sendable ? activeForeground : Palette.muted.opacity(0.45))
            .background {
              Circle().fill(sendable ? activeFill : Palette.accent).padding(4)
                .overlay {
                  if sendable, let edge = sendStyle.edge {
                    Circle().strokeBorder(edge, lineWidth: 1).padding(4)
                  }
                }
            }
            .impactPop(trigger: sendPulse, scale: 1.14, hitstopMs: TactileMetrics.hitstopSendMs)
            .impactRing(trigger: sendPulse, color: activeFill, cornerRadius: 22, hitstopMs: TactileMetrics.hitstopSendMs)
            .disabled(!sendable)
            .accessibilityLabel(Copy.send).accessibilityIdentifier("group.composer.send")
            .transition(reduceMotion ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
            }
          }
          .padding(.horizontal, 6).padding(.bottom, 4)
        }
        .animation(reduceMotion ? nil : TactileMotion.snappy, value: store.replyTo?.target)
        .animation(reduceMotion ? nil : TactileMotion.snappy, value: voiceSlot)
        .modifier(ComposerMaterial(reduceTransparency: reduceTransparency))
        #if os(macOS)
        .background {
          if let dictation {
            let keys = editable && !choosing && room?.voicePreferences.voiceMode.active != true
            DictationKeys(store: dictation.store, draft: dictation.draft, enabled: keys).accessibilityHidden(true)
              .modifier(DictationMenuItem(store: dictation.store, draft: dictation.draft, enabled: keys))
          }
        }
        #endif
      }
    }
    .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 10)
    .frame(maxWidth: ConversationAppearance.width).frame(maxWidth: .infinity)
    #if os(macOS)
    .onAppear { focused = true }
    #endif
    .modifier(DictationVisit(room: room))
    .onChange(of: room?.voicePreferences.dictation.insertions) {
      guard room?.voicePreferences.dictation.machine.botId == DictationDraft.key(store.groupId) else { return }
      selection = focused ? TextSelection(insertionPoint: store.draft.endIndex) : nil
    }
    .onChange(of: store.replyTo?.target) { _, target in if target != nil { focused = true } }
    .onDisappear { store.flushDraft() }
  }

  private var chooser: some View {
    #if os(macOS)
    VStack(spacing: 0) {
      HStack {
        Text("To").font(Typography.name)
        Spacer()
        Button(Copy.done) { choosing = false }.keyboardShortcut(.defaultAction)
      }.padding(12)
      Divider()
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          peopleOnly
          Text(recipientExplanation).font(Typography.caption).foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
          Divider()
          Text("Ask a bot").font(Typography.caption).foregroundStyle(Palette.muted)
          botChoices
        }.padding(12)
      }
    }
    .foregroundStyle(Palette.foreground).disabled(!editable)
    #else
    NavigationStack {
      List {
        Section { peopleOnly } footer: { Text(recipientExplanation) }
        Section("Ask a bot") { botChoices }
      }
      .navigationTitle("To")
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { choosing = false } } }
    }
    .disabled(!editable)
    #endif
  }

  private var recipientExplanation: String { "Everyone in this group sees the message. @mentions can also ask a bot." }

  private var peopleOnly: some View {
    Button {
      Haptics.play(.selection)
      store.selectRecipients([])
    } label: {
      HStack { Text("People only"); Spacer(); if store.addressed.isEmpty { Image(systemName: "checkmark") } }
        .frame(minHeight: 44).contentShape(Rectangle())
    }
    .buttonStyle(TactilePressStyle(scale: 0.98, hoverCornerRadius: 10)).accessibilityAddTraits(store.addressed.isEmpty ? .isSelected : [])
  }

  private var botChoices: some View {
    ForEach(group.bots, id: \.self) { id in
      let bot = bots.first { $0.id == id } ?? RosterBot(id: id, name: "A bot")
      Button {
        Haptics.play(.selection)
        store.selectRecipients(store.addressed.contains(id) ? store.addressed.filter { $0 != id } : store.addressed + [id])
      } label: {
        HStack(spacing: 12) {
          RosterFace(bot: bot, size: 28)
          Text(bot.name); Spacer()
          if store.addressed.contains(id) { Image(systemName: "checkmark") }
        }.frame(minHeight: 44).contentShape(Rectangle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.98, hoverCornerRadius: 10)).accessibilityLabel("Ask \(bot.name)")
      .accessibilityAddTraits(store.addressed.contains(id) ? .isSelected : [])
    }
  }

  private func send() {
    guard sendable else { return }
    Haptics.play(.send)
    sendPulse &+= 1
    Task { await store.send() }
  }
}
