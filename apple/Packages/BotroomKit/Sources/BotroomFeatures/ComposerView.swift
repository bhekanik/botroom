import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
#if os(macOS)
import AppKit
#endif

struct ComposerView: View {
  @Bindable var composer: ComposerStore
  let bot: RosterBot
  let connected: Bool
  let working: Bool
  let modelOverride: ConversationModelOverride?
  @Binding var modelExplanationPresented: Bool
  var room: RoomStore? = nil
  @FocusState private var focused: Bool
  @State private var selection: TextSelection?
  @State private var pendingStarterCaret = false
  @State private var modelCaret: TextSelection?
  @State private var modelCaretBotId: String?
  @State private var pendingModelCaret = false
  @State private var dropTargeted = false
  @State private var files: FilesVisit?
  @State private var addsFile = false
  @State private var addRequest = 0
  @State private var flow: ComposerFlow?
  @State private var stopPulse = 0
  @Environment(\.conversationFont) private var conversationFont
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(CallCoordinator.self) private var envCalls: CallCoordinator?
  @AppStorage(AccentPreference.storageKey) private var accent = AccentPreference.bot
  @ReducedMotion private var reduceMotion

  private var isCallActiveForThisBot: Bool {
    let calls = envCalls ?? CallCoordinator.installed
    return calls?.isCallActive == true && calls?.activeBotId == bot.id
  }

  private struct StarterFocus: Equatable {
    let botId: String
    let revision: Int
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let result = composer.replyRetry.result {
        switch result {
        case .unknown:
          HStack {
            Text(Copy.retryUnknown)
            if composer.replyRetry.canCheck {
              Button(Copy.check) { Task { await composer.replyRetry.check() } }.disabled(!connected)
            }
          }.font(Typography.caption)
        case .refused(let message):
          HStack(spacing: 12) {
            Text(message.isEmpty ? Copy.couldntSend : message)
              .font(Typography.caption)
              .foregroundStyle(Palette.destructive)
              .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button("Dismiss") { composer.replyRetry.dismissRefusal() }
              .buttonStyle(.plain)
              .font(Typography.caption)
              .foregroundStyle(Palette.muted)
              .frame(minHeight: 32)
              .accessibilityIdentifier("composer.retry.dismiss")
          }
        case .accepted, .replayed, .signedOut: EmptyView()
        }
      }
      if composer.draftStorageFailed { Text(Copy.draftStorageFailed).font(Typography.caption).foregroundStyle(Palette.destructive) }
      if let notice = composer.notice {
        TimelineView(.periodic(from: .now, by: 1)) { context in
          HStack {
            Text(words(notice, now: context.date))
              .font(Typography.caption)
              .foregroundStyle(Palette.destructive)
            if composer.needsStopCheck {
              Button(Copy.check) { Task { await composer.check() } }
                .disabled(composer.stopPressed || !connected)
            }
          }
        }
      }
      if composer.stopRetry != nil && composer.notice == nil {
        Text(Copy.stopUnknown)
          .font(Typography.caption)
          .foregroundStyle(Palette.destructive)
          .fixedSize(horizontal: false, vertical: true)
      }
      StopRetryButton(composer: composer, connected: connected)
      ForEach(composer.recoverable) { entry in
        HStack {
          Text(entry.text ?? "").font(Typography.caption).lineLimit(2).textSelection(.enabled)
          Spacer(minLength: 4)
          TimelineView(.periodic(from: .now, by: 1)) { context in
            Button(entry.state == .unknown ? Copy.check : Copy.sendAgain) {
              Task {
                if entry.state == .unknown { await composer.check(entry.id) }
                else { await composer.sendAgain(entry.id, working: working) }
              }
            }
            .disabled(entry.state == .unknown
              ? !connected || composer.busy || composer.recovering || retryWait(context.date)
              : !composer.canSendAgain(connected: connected, now: context.date))
          }
        }
        .padding(8)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 10))
      }
      if composer.isOverLimit { Text(Copy.messageTooLong).font(Typography.caption).foregroundStyle(Palette.destructive) }
      if composer.isOverBodyLimit { Text(Copy.messageTooLarge).font(Typography.caption).foregroundStyle(Palette.destructive) }
      VStack(alignment: .leading, spacing: 0) {
      if let modelOverride {
        ConversationModelChip(model: modelOverride, isPresented: $modelExplanationPresented)
          .padding(.horizontal, 12).padding(.top, 4)
      }
      if let quote = composer.replyTo {
        MessageQuotePreview(quote: quote, botName: bot.name, draft: true) {
          Haptics.play(.soft)
          composer.replyTo = nil
          focused = true
        }
          .accessibilityIdentifier("composer.reply")
          .padding(.leading, 8).padding(.trailing, 6).padding(.top, 8)
          .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
      }
      if !composer.attachments.isEmpty || composer.attachments.problem != nil || composer.attachments.removed != nil {
        AttachmentStrip(composer: composer)
          .padding(.top, 10)
          .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
      }
      if let room {
        VoiceModeBar(store: room.voicePreferences.voiceMode, key: voiceKey, title: bot.name, address: room.profile.address, face: bot)
        DictationBar(store: room.voicePreferences.dictation, draft: DictationDraft(composer, room), address: room.profile.address)
      }
      HStack(alignment: .bottom, spacing: 2) {
        AttachmentButton(attachments: composer.attachments, model: modelOverride, chooseModel: { modelExplanationPresented = true },
                         showFiles: room.map { room in { files = FilesVisit(store: fileStore(room)) } },
                         addRequest: addRequest, flow: room == nil || composer.thread != nil ? nil : { flow = $0 })
        TextField(Copy.messagePlaceholder(bot.name), text: $composer.draft, selection: $selection, prompt: fieldPrompt, axis: .vertical)
          .lineLimit(1...6)
          .font(conversationFont)
          .foregroundStyle(Palette.foreground)
          .padding(.vertical, 10).padding(.leading, 2).padding(.trailing, 8)
          .textFieldStyle(.plain)
          .focused($focused)
          .accessibilityLabel(typeSize.isAccessibilitySize ? Text("Write to \(bot.name)") : Text(Copy.messagePlaceholder(bot.name)))
          .accessibilityIdentifier("composer.field")
          #if os(macOS)
          .onKeyPress(keys: [.return], phases: .down) { press in
            let editor = NSApp.keyWindow?.firstResponder as? NSTextView
            guard !modelExplanationPresented else { return .handled }
            guard editor?.hasMarkedText() != true else { return .ignored }
            if press.modifiers.contains(.shift) {
              guard let editor else { return .ignored }
              editor.insertNewlineIgnoringFieldEditor(nil)
            } else {
              send()
            }
            return .handled
          }
          #endif
        if let room {
          if !room.voicePreferences.voiceMode.active && !isCallActiveForThisBot {
            DictationButton(store: room.voicePreferences.dictation, draft: DictationDraft(composer, room))
          }
          if !isCallActiveForThisBot && composer.trimmedIsEmpty && (!working || room.voicePreferences.voiceMode.isOn(voiceKey)) {
            VoiceModeButton(store: room.voicePreferences.voiceMode, key: voiceKey, blocked: room.voicePreferences.dictation.active)
              .transition(reduceMotion ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
          }
        }
        if !isCallActiveForThisBot && composer.trimmedIsEmpty && working && composer.stopRetry == nil {
          Button {
            Haptics.play(.stop)
            stopPulse &+= 1
            Task { await composer.stop() }
          } label: {
            Image(systemName: "stop.fill").font(.system(size: 15, weight: .semibold))
              .frame(width: 36, height: 36).background(Palette.accent, in: Circle())
              .impactPop(trigger: stopPulse, scale: 1.12, hitstopMs: TactileMetrics.hitstopStopMs)
              .impactRing(trigger: stopPulse, color: Palette.foreground, cornerRadius: 18, hitstopMs: TactileMetrics.hitstopStopMs)
              .frame(width: 44, height: 44)
              .contentShape(Rectangle())
          }
          .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 36, hoverOpacity: 0.95))
          .foregroundStyle(Palette.foreground)
          .disabled(!connected || composer.stopPressed || composer.stopping || composer.busy || composer.recovering || composer.replyRetry.busy || composer.replyRetry.awaitingRun || composer.recoverable.contains(where: { $0.state == .unknown }) || composer.activeRunId() == nil)
          .accessibilityLabel(Copy.stop)
          .accessibilityIdentifier("composer.stop")
          .transition(reduceMotion ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
        } else if !(room != nil && composer.trimmedIsEmpty) {
          TimelineView(.periodic(from: .now, by: 1)) { context in
            let enabled = composer.canSend(connected: connected, working: working, now: context.date) && !dictating
            let sendStyle = PersonBubbleStyle.resolve(bot: bot, accent: accent, scheme: colorScheme)
            let activeFill = sendStyle.tinted ? sendStyle.background : Palette.foreground
            let activeForeground = sendStyle.tinted ? sendStyle.foreground : Palette.background
            Button(action: send) {
              Image(systemName: "arrow.up")
                .font(.system(size: 17, weight: .semibold))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 36, hoverOpacity: 0))
            .foregroundStyle(enabled ? activeForeground : Palette.muted.opacity(0.45))
            .background {
              Circle().fill(enabled ? activeFill : Palette.accent).padding(4)
                .overlay {
                  if enabled, let edge = sendStyle.edge {
                    Circle().strokeBorder(edge, lineWidth: 1).padding(4)
                  }
                }
            }
            .impactPop(trigger: composer.sendCount, scale: 1.14, hitstopMs: TactileMetrics.hitstopSendMs)
            .impactRing(trigger: composer.sendCount, color: activeFill, cornerRadius: 22, hitstopMs: TactileMetrics.hitstopSendMs)
            .disabled(!enabled)
            .accessibilityLabel(Copy.send)
            .accessibilityHint(Copy.returnToSend)
            .accessibilityIdentifier("composer.send")
          }
          .transition(reduceMotion ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
        }
      }
      .padding(.horizontal, 6).padding(.vertical, 4)
      }
      .animation(reduceMotion ? nil : TactileMotion.snappy, value: composer.replyTo != nil)
      .animation(reduceMotion ? nil : TactileMotion.snappy, value: composer.attachments.isEmpty)
      .animation(reduceMotion ? nil : TactileMotion.snappy, value: composer.trimmedIsEmpty)
      .animation(reduceMotion ? nil : TactileMotion.snappy, value: working)
      .modifier(ComposerMaterial(reduceTransparency: reduceTransparency))
      #if os(macOS)
      .background {
        if let room {
          DictationKeys(store: room.voicePreferences.dictation, draft: DictationDraft(composer, room), enabled: !modelExplanationPresented && !room.voicePreferences.voiceMode.active)
            .accessibilityHidden(true)
            .modifier(DictationMenuItem(store: room.voicePreferences.dictation, draft: DictationDraft(composer, room), enabled: !modelExplanationPresented && !room.voicePreferences.voiceMode.active))
        }
      }
      .overlay {
        MacAttachmentInput(attachments: composer.attachments, enabled: true, acceptsPaste: focused, targeted: $dropTargeted)
          .accessibilityHidden(true)
      }
      .overlay {
        if dropTargeted {
          RoundedRectangle(cornerRadius: 27).strokeBorder(Palette.primary, lineWidth: 2)
            .background(Palette.card.opacity(0.92), in: RoundedRectangle(cornerRadius: 27))
            .overlay { Text(Copy.dropToAttach).font(Typography.meta).foregroundStyle(Palette.foreground) }
            .allowsHitTesting(false)
        }
      }
      #endif
    }
    .padding(.horizontal, 16)
    .padding(.top, 12).padding(.bottom, 10)
    .frame(maxWidth: ConversationAppearance.width)
    .frame(maxWidth: .infinity)
    .modifier(DictationVisit(room: room, interruptRecordingOnEnter: composer.thread != nil))
    .sheet(item: $files, onDismiss: {
      if addsFile { addsFile = false; addRequest += 1 }
    }) { visit in
      FilesSheet(store: visit.store, deleted: { fileConversation?.markGone(attachment: $0.id) },
                 add: composer.attachments.room == 0 ? nil : { addsFile = true; files = nil }, outputs: room?.botProfiles.outputs)
    }
    .modifier(ComposerFlows(bot: bot, room: room, flow: $flow))
    .onChange(of: room?.voicePreferences.dictation.insertions) {
      guard room?.voicePreferences.dictation.machine.botId == DictationDraft.key(for: composer) else { return }
      selection = focused ? TextSelection(insertionPoint: composer.draft.endIndex) : nil
    }
    .onDisappear { composer.flushDraft(); pendingStarterCaret = false; modelExplanationPresented = false }
    .onChange(of: modelOverride) { modelExplanationPresented = false }
    .onChange(of: composer.replyTo) { _, quote in if quote != nil { focused = true } }
    .onChange(of: StarterFocus(botId: bot.id, revision: composer.starterSelection)) { previous, current in
      guard previous.botId == current.botId else { selection = nil; pendingStarterCaret = false; return }
      pendingStarterCaret = true
      if !focused { selection = nil }
      focused = true
      placeStarterCaret()
    }
    .onChange(of: focused) {
      placeStarterCaret()
      restoreModelCaret()
    }
    #if os(macOS)
    .onChange(of: modelExplanationPresented) { _, presented in
      if presented {
        modelCaret = selection ?? TextSelection(insertionPoint: composer.draft.endIndex)
        modelCaretBotId = bot.id
        focused = false
      } else {
        pendingModelCaret = true
        focused = true
        restoreModelCaret()
      }
    }
    .onAppear { focused = true }
    .onChange(of: bot.id) { _, _ in focused = true }
    #endif
    .onChange(of: composer.sendCount) { _, _ in Haptics.play(.send) }
    .onChange(of: composer.notice) { _, notice in
      if let notice, notice != .checking { Haptics.play(.error) }
    }
    .onChange(of: composer.replyRetry.result) { _, result in
      if case .refused = result { Haptics.play(.error) }
    }
  }

  private var dictating: Bool { room?.voicePreferences.dictation.blocksSend(DictationDraft.key(for: composer)) ?? false }
  private var voiceKey: String { VoiceModeTarget.key(for: composer) }

  private func fileStore(_ room: RoomStore) -> ConversationFilesStore? {
    if let chatId = composer.thread { return room.canWrite(inThread: chatId) ? room.conversationFiles(chatId: chatId) : nil }
    return room.conversationFiles(forBot: bot.id)
  }

  private var fileConversation: ConversationStore? {
    guard let room else { return nil }
    if let chatId = composer.thread { return room.conversation(chatId: chatId) }
    return room.conversation(forBot: bot.id)
  }

  private var fieldPrompt: Text {
    Text(typeSize.isAccessibilitySize ? "Write" : Copy.messagePlaceholder(bot.name)).foregroundStyle(Palette.muted)
  }

  private func placeStarterCaret() {
    guard focused, pendingStarterCaret else { return }
    selection = TextSelection(insertionPoint: composer.draft.endIndex)
    pendingStarterCaret = false
  }

  private func restoreModelCaret() {
    guard focused, pendingModelCaret else { return }
    pendingModelCaret = false
    if modelCaretBotId == bot.id { selection = modelCaret }
    modelCaret = nil
    modelCaretBotId = nil
  }

  private func send() {
    guard !modelExplanationPresented, !dictating, composer.canSend(connected: connected, working: working) else { return }
    Task { await composer.send(working: working) }
  }

  private func retryWait(_ now: Date) -> Bool {
    if case .tooMany(let until) = composer.notice { return until > now }
    return false
  }

  private func words(_ notice: ComposerNotice, now: Date) -> String {
    switch notice {
    case .refused(let text): text
    case .tooMany(let until): Copy.tooManyMessages(max(0, Int(ceil(until.timeIntervalSince(now)))))
    case .checking: Copy.checkingSend
    case .notLanded: Copy.notLanded
    case .mayHaveGone: Copy.mayHaveGone
    case .couldntSend: Copy.couldntSend
    case .filesExpired: Copy.filesExpired
    case .stopUnknown: Copy.stopUnknown
    case .stopRefused(let reason): reason
    }
  }
}

struct StopRetryButton: View {
  let composer: ComposerStore
  let connected: Bool
  var botName: String? = nil
  var accessibilityId: String = "composer.stopRetry"

  var body: some View {
    if composer.stopRetry != nil {
      Button(Copy.tryStopAgain) { Task { await composer.retryStop() } }
        .buttonStyle(.bordered)
        .font(Typography.caption)
        .disabled(!connected || composer.stopPressed || composer.busy || composer.recovering)
        .accessibilityLabel(botName.map { "\(Copy.tryStopAgain) for \($0)" } ?? Copy.tryStopAgain)
        .accessibilityIdentifier(accessibilityId)
    }
  }
}

struct StopRetryFeedback: View {
  let composer: ComposerStore
  let connected: Bool

  var body: some View {
    if let text = feedbackText {
      HStack(spacing: 6) {
        Text(text)
          .font(Typography.caption)
          .foregroundStyle(Palette.destructive)
          .fixedSize(horizontal: false, vertical: true)
        if composer.needsStopCheck {
          Button(Copy.check) { Task { await composer.check() } }
            .buttonStyle(.bordered)
            .font(Typography.caption)
            .disabled(!connected || composer.stopPressed || composer.busy || composer.recovering)
        } else if case .stopRefused = composer.notice {
          Button(Copy.done) { composer.dismissNotice() }
            .buttonStyle(.plain)
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
        }
      }
      .accessibilityIdentifier("composer.stopFeedback")
    }
  }

  private var feedbackText: String? {
    switch composer.notice {
    case .stopUnknown: Copy.stopUnknown
    case .stopRefused(let reason): reason
    default: composer.stopRetry != nil ? Copy.stopUnknown : nil
    }
  }
}

struct FilesVisit: Identifiable {
  let id = UUID()
  let store: ConversationFilesStore?
}

struct ComposerMaterial: ViewModifier {
  let reduceTransparency: Bool

  func body(content: Content) -> some View {
    let shape = RoundedRectangle(cornerRadius: 27, style: .continuous)
    if reduceTransparency {
      content
        .background(Palette.card, in: shape)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Palette.border, lineWidth: 1))
    } else {
      content
        .clipShape(shape)
        .glassEffect(.regular.interactive(), in: shape)
    }
  }
}
