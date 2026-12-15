import BotroomCore
import SwiftUI
#if os(macOS)
import AppKit
#endif

@MainActor
final class VoiceModeReader: VoiceModeSpeech {
  let player: MessageReadAloud
  let room: RoomStore

  init(player: MessageReadAloud, room: RoomStore) {
    self.player = player
    self.room = room
  }

  func read(id: String, title: String, text: String, chatId: String?, route: any ReadAloudRoute) {
    player.play(id, markdown: text, title: title, room: room, chatId: chatId, route: route)
  }

  func pause() { if player.state.isActive && !player.state.paused { player.togglePause() } }
  func resume() { if player.state.paused { player.togglePause() } }
  func rewind() { player.seek(by: -15) }
  func stop() { player.stop() }
  var reading: Bool { player.state.isActive }
  var problem: String? { player.state.error }
}

extension VoiceModeTarget {
  static func key(for composer: ComposerStore) -> String {
    if let thread = composer.thread { return "thread:\(thread)" }
    return "bot:\(composer.botId)"
  }

  static func conversation(bot: RosterBot, room: RoomStore, composer: ComposerStore, working: @escaping @MainActor () -> Bool, player: MessageReadAloud) -> VoiceModeTarget {
    let thread = composer.thread
    let window = {
      if let thread { return room.conversation(chatId: thread).window }
      return room.conversation(forBot: bot.id)?.window
    }
    return VoiceModeTarget(
      key: key(for: composer), title: bot.name, chatId: { thread ?? room.chatIds[bot.id] },
      replies: { VoiceReply.replies(window()?.messages ?? []) }, live: { window()?.liveText },
      busy: working, typing: { !composer.trimmedIsEmpty },
      send: { text in
        let before = composer.acceptedSendCount
        if let task = composer.ask(text, working: working()) { await task.value }
        let ok = composer.acceptedSendCount > before
        if !ok && !composer.draft.contains(text) { composer.draft = composer.trimmedIsEmpty ? text : DictationDraft.appended(text, to: composer.draft) }
        return ok
      },
      speech: VoiceModeReader(player: player, room: room))
  }

  static func group(_ id: String, title: String, store: GroupConversationStore, room: RoomStore, player: MessageReadAloud) -> VoiceModeTarget {
    VoiceModeTarget(
      key: "group:\(id)", title: title, chatId: { nil },
      replies: {
        (store.conversation?.items ?? []).filter { $0.kind == .bot && ($0.failed ?? "").isEmpty && !$0.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
          .map { VoiceReply(key: $0.id, text: $0.body) }
      },
      live: { nil },
      busy: { !(store.conversation?.status.isEmpty ?? true) || !(store.conversation?.queued.isEmpty ?? true) },
      typing: { !store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty },
      send: { text in
        guard store.canSendVoice else {
          if !store.draft.contains(text) { store.draft = DictationDraft.appended(text, to: store.draft) }
          return false
        }
        return await store.sendSpoken(text)
      },
      speech: VoiceModeReader(player: player, room: room))
  }
}

struct VoiceModeVisit: ViewModifier {
  let store: VoiceModeStore?
  let target: VoiceModeTarget?
  let feed: VoiceFeed
  let player: MessageReadAloud
  var restoresPrevious = false
  @Environment(\.scenePhase) private var scenePhase
  @Environment(CallCoordinator.self) private var envCalls: CallCoordinator?
  @State private var owner = VoiceIdleOwner()

  private var calls: CallCoordinator? { envCalls ?? CallCoordinator.installed }
  private var botId: String? {
    guard let key = target?.key, key.hasPrefix("bot:") else { return nil }
    return String(key.dropFirst("bot:".count))
  }

  func body(content: Content) -> some View {
    content
      .onAppear {
        attach()
        calls?.onStopVoiceMode = { [weak store] in
          store?.stop()
        }
        startCallVoiceIfPending()
      }
      .onChange(of: target?.key) { old, _ in
        if let old { store?.detach(old) }
        attach()
        startCallVoiceIfPending()
      }
      .onChange(of: calls?.pendingVoiceBotId) { _, _ in
        startCallVoiceIfPending()
      }
      .onChange(of: calls?.isCallActive) { wasActive, isActive in
        guard wasActive == true, isActive == false, let key = target?.key, store?.isOn(key) == true else { return }
        store?.stop()
      }
      .onChange(of: calls?.isMuted) { _, muted in
        guard let muted, let botId, calls?.activeBotId == botId else { return }
        store?.setHidden(muted)
      }
      .onChange(of: store?.active) { wasOn, isOn in
        guard wasOn == true, isOn == false, let botId, calls?.activeBotId == botId, calls?.isConnected == true else { return }
        calls?.endCall()
      }
      .onDisappear {
        if let key = target?.key, !(botId != nil && calls?.activeBotId == botId && calls?.isCallActive == true) {
          store?.detach(key)
        }
        player.dropIdle(owner)
      }
      .onChange(of: feed) { if target != nil { store?.changed() } }
      .onChange(of: store?.state.phase) { _, phase in
        if target != nil, phase == .listening, store?.state.mic == .live { AccessibilityNotification.Announcement("Listening").post() }
      }
      #if os(iOS)
      .onChange(of: scenePhase) { _, phase in
        guard target != nil else { return }
        if CallCoordinator.installed?.isCallActive == true {
          store?.setHidden(false)
          return
        }
        switch phase {
        case .background:
          if store?.state.phase == .speaking || player.state.isActive {
            store?.setHidden(true)
          } else {
            store?.stop()
          }
        case .inactive: store?.setHidden(true)
        default: store?.setHidden(false)
        }
      }
      #else
      .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in if target != nil { store?.setHidden(true) } }
      .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in if target != nil { store?.setHidden(false) } }
      .onReceive(NotificationCenter.default.publisher(for: NSApplication.didHideNotification)) { _ in if target != nil { store?.stop() } }
      .background { MinimiseWatch { if target != nil { store?.stop() } } }
      .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.screensDidSleepNotification)) { _ in if target != nil { store?.stop() } }
      .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.willSleepNotification)) { _ in if target != nil { store?.stop() } }
      .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.sessionDidResignActiveNotification)) { _ in if target != nil { store?.stop() } }
      .onReceive(DistributedNotificationCenter.default().publisher(for: .init("com.apple.screenIsLocked"))) { _ in if target != nil { store?.stop() } }
      #endif
  }

  private func attach() {
    guard let store, let target else { return }
    store.attach(target, restoresPrevious: restoresPrevious)
    let key = target.key
    player.onIdle(owner) { [weak store] in store?.speechIdle(for: key) }
  }

  private func startCallVoiceIfPending() {
    guard let store, let target, let botId, let calls else { return }
    guard calls.consumePendingVoiceStart(botId: botId) else { return }
    if !store.isOn(target.key) {
      store.request(target.key)
    }
    store.setHidden(calls.isMuted)
    AccessibilityNotification.Announcement("Connected call with \(target.title)").post()
  }
}

final class VoiceIdleOwner {}

#if os(macOS)
struct MinimiseWatch: NSViewRepresentable {
  let minimised: () -> Void

  func makeNSView(context: Context) -> WindowView {
    let view = WindowView()
    view.minimised = minimised
    return view
  }

  func updateNSView(_ view: WindowView, context: Context) { view.minimised = minimised }

  final class WindowView: NSView {
    var minimised: () -> Void = {}
    private var token: NSObjectProtocol?

    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      if let token { NotificationCenter.default.removeObserver(token) }
      token = window.map { window in
        NotificationCenter.default.addObserver(forName: NSWindow.didMiniaturizeNotification, object: window, queue: nil) { [weak self] _ in
          MainActor.assumeIsolated { self?.minimised() }
        }
      }
    }
  }
}
#endif
