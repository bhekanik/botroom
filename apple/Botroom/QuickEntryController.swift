#if os(macOS)
import AppKit
import BotroomCore
import BotroomDesign
import BotroomFeatures
import Carbon.HIToolbox
import SwiftUI

private nonisolated let quickEntryHotKeySignature: OSType = 0x4254524D
private nonisolated let quickEntryHotKeyID: UInt32 = 1

@MainActor
final class QuickEntryController: NSObject, NSWindowDelegate {
  static let shared = QuickEntryController()

  private var hotKeyRef: EventHotKeyRef?
  private var eventHandlerRef: EventHandlerRef?
  private var panel: NSPanel?
  private var presentation: QuickEntryPresentation?
  private var roomProvider: (() -> RoomStore?)?
  private var openBotHandler: ((String, String) -> Void)?

  func install(
    roomProvider: @escaping () -> RoomStore?,
    openBot: @escaping (String, String) -> Void
  ) {
    self.roomProvider = roomProvider
    self.openBotHandler = openBot
    NSApp.servicesProvider = self
    registerGlobalHotKey()
  }

  private func registerGlobalHotKey() {
    guard hotKeyRef == nil else { return }
    var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(
      GetApplicationEventTarget(),
      { _, _, _ in
        Task { @MainActor in
          QuickEntryController.shared.toggle()
        }
        return noErr
      },
      1,
      &eventType,
      nil,
      &eventHandlerRef
    )
    let id = EventHotKeyID(signature: quickEntryHotKeySignature, id: quickEntryHotKeyID)
    RegisterEventHotKey(
      UInt32(kVK_Space),
      UInt32(controlKey | optionKey),
      id,
      GetApplicationEventTarget(),
      0,
      &hotKeyRef
    )
  }

  func toggle() {
    if presentation?.visible == true, panel?.isVisible == true {
      close()
    } else {
      open(prefill: nil, botId: nil)
    }
  }

  func open(prefill: String? = nil, botId: String? = nil, fromMenu: Bool = false) {
    guard let room = roomProvider?() else {
      NSApp.activate()
      return
    }
    let bots = sortedBots(in: room)
    guard !bots.isEmpty else {
      NSApp.activate()
      return
    }
    let selected = botId.flatMap { id in bots.first(where: { $0.id == id })?.id } ?? bots[0].id
    let visit = QuickEntryPresentation()
    presentation = visit
    let contentView = QuickEntryView(
      presentation: visit, bots: bots,
      initialBotId: selected,
      initialText: prefill ?? "",
      onSend: { [weak self, weak room] chosenBotId, text, operationID in
        guard let room, self?.presentation === visit, visit.visible, self?.roomProvider?() === room else { return nil }
        let chatId = await room.sendQuickMessage(botId: chosenBotId, text: text, operationId: operationID)
        guard self?.presentation === visit, visit.visible, self?.roomProvider?() === room else { return nil }
        return chatId != nil
      },
      onOpenConversation: { [weak self, weak room] chosenBotId in
        guard let room, self?.presentation === visit, visit.visible, self?.roomProvider?() === room else { return }
        if let chatId = room.chatIds[chosenBotId] {
          self?.openBotHandler?(chosenBotId, chatId)
        }
        self?.close()
      },
      onClose: { [weak self] in
        if self?.presentation === visit { self?.close() }
      }
    )
    let hosting = NSHostingController(rootView: contentView)
    let window: NSPanel
    if let existing = panel {
      existing.contentViewController = hosting
      window = existing
    } else {
      let created = QuickEntryPanel(
        contentRect: NSRect(x: 0, y: 0, width: 520, height: 196),
        styleMask: [.titled, .fullSizeContentView, .nonactivatingPanel],
        backing: .buffered,
        defer: false
      )
      created.titleVisibility = .hidden
      created.titlebarAppearsTransparent = true
      created.isMovableByWindowBackground = true
      created.level = .floating
      created.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
      created.backgroundColor = .clear
      created.isOpaque = false
      created.hasShadow = true
      created.delegate = self
      created.contentViewController = hosting
      panel = created
      window = created
    }
    window.animationBehavior = .none
    window.ignoresMouseEvents = false
    let pointer = NSEvent.mouseLocation
    let screen = NSScreen.screens.first { $0.frame.contains(pointer) } ?? NSScreen.main
    let destination = screen.map { QuickEntryPresentation.frame(in: $0.visibleFrame, size: window.frame.size) } ?? window.frame
    visit.window = window
    if fromMenu {
      visit.offset.width = max(-40, min(40, (pointer.x - destination.midX) * 0.1))
    }
    if !window.isVisible || window.screen != screen {
      window.alphaValue = 0
      window.setFrame(reduced ? destination : visit.raised(destination), display: false)
    }
    window.makeKeyAndOrderFront(nil)
    animate(visit, to: destination, visible: true)
  }

  private var reduced: Bool {
    NSWorkspace.shared.accessibilityDisplayShouldReduceMotion || UserDefaults.standard.bool(forKey: "appearance.reduceMotion")
  }

  func close() {
    guard let panel, let presentation, presentation.visible else { return }
    panel.ignoresMouseEvents = true
    animate(presentation, to: reduced ? panel.frame : presentation.raised(panel.frame), visible: false)
  }

  private func animate(_ visit: QuickEntryPresentation, to frame: NSRect, visible: Bool) {
    guard let window = visit.window else { return }
    visit.visible = visible
    NSAnimationContext.runAnimationGroup { context in
      context.duration = reduced ? 0.08 : visit.duration
      context.timingFunction = CAMediaTimingFunction(name: visible ? .easeOut : .easeIn)
      window.animator().alphaValue = visible ? 1 : 0
      window.animator().setFrame(frame, display: true)
    } completionHandler: { [weak self] in
      guard !visible else { return }
      Task { @MainActor in
        guard let self, self.presentation === visit else { return }
        visit.window?.orderOut(nil)
        self.presentation = nil
      }
    }
  }

  private func sortedBots(in room: RoomStore) -> [RosterBot] {
    let source = room.rosterBots.isEmpty ? room.bots : room.rosterBots
    return source.sorted { a, b in
      let aPin = a.roster?.pinned == true
      let bPin = b.roster?.pinned == true
      if aPin != bPin { return aPin }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
  }

  @objc func sendSelectionToBotroom(
    _ pboard: NSPasteboard,
    userData: String?,
    error: AutoreleasingUnsafeMutablePointer<NSString?>
  ) {
    let text = pboard.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let url = pboard.string(forType: .URL)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let combined = [text, url].compactMap { value -> String? in
      guard let value, !value.isEmpty else { return nil }
      return value
    }
    let unique = Array(NSOrderedSet(array: combined)) as? [String] ?? combined
    open(prefill: unique.joined(separator: "\n\n"), botId: nil)
  }
}

private final class QuickEntryPanel: NSPanel {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { false }
}

@MainActor @Observable private final class QuickEntryPresentation {
  weak var window: NSWindow?
  var visible = false
  var offset = CGSize(width: 0, height: 18)
  var duration: TimeInterval { visible ? 0.14 : 0.16 }

  static func frame(in screen: NSRect, size: NSSize) -> NSRect {
    NSRect(x: screen.midX - size.width / 2, y: max(screen.minY, screen.maxY - screen.height / 4 - size.height),
           width: size.width, height: size.height)
  }

  func raised(_ frame: NSRect) -> NSRect {
    frame.offsetBy(dx: offset.width, dy: offset.height)
  }
}

private struct QuickEntryView: View {
  let presentation: QuickEntryPresentation
  let bots: [RosterBot]
  let onSend: (String, String, String) async -> Bool?
  let onOpenConversation: (String) -> Void
  let onClose: () -> Void

  @State private var draft: QuickMessageDraft
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage("appearance.reduceMotion") private var appReduced = false
  private var reduced: Bool { systemReduced || appReduced }
  @FocusState private var focused: Bool

  init(
    presentation: QuickEntryPresentation,
    bots: [RosterBot],
    initialBotId: String,
    initialText: String,
    onSend: @escaping (String, String, String) async -> Bool?,
    onOpenConversation: @escaping (String) -> Void,
    onClose: @escaping () -> Void
  ) {
    self.presentation = presentation
    self.bots = bots
    self.onSend = onSend
    self.onOpenConversation = onOpenConversation
    self.onClose = onClose
    _draft = State(initialValue: QuickMessageDraft(bot: initialBotId, text: initialText))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(bots) { bot in
              Button {
                guard draft.bot != bot.id else { return }
                Haptics.play(.selection)
                draft.bot = bot.id
                focused = true
              } label: {
                Text(bot.name)
                  .font(Typography.caption)
                  .padding(.horizontal, 10)
                  .padding(.vertical, 5)
                  .background(
                    draft.bot == bot.id ? Palette.primary : Palette.accent,
                    in: Capsule()
                  )
                  .foregroundStyle(draft.bot == bot.id ? Palette.primaryForeground : Palette.foreground)
                  .animation(TactileMotion.change(reduced: reduced), value: draft.bot == bot.id)
              }
              .buttonStyle(TactilePressStyle(scale: 0.98, hoverCornerRadius: 12))
              .accessibilityAddTraits(draft.bot == bot.id ? .isSelected : [])
            }
          }
        }
        Button(action: attachClipboard) {
          Label("Clipboard", systemImage: "doc.on.clipboard")
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
        }
        .buttonStyle(TactilePressStyle(scale: 1, hoverCornerRadius: 6))
      }

      TextField("Ask \(selectedBotName)…", text: $draft.text, axis: .vertical)
        .textFieldStyle(.plain)
        .font(Typography.body)
        .lineLimit(2...6)
        .focused($focused)
        .onSubmit {
          send()
        }

      HStack {
        Text(draft.status ?? "Return to send · Esc to close")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .lineLimit(2)
          .contentTransition(.opacity)
          .animation(TactileMotion.change(reduced: reduced), value: draft.status)
        Spacer()
        Button("Open chat") {
          onOpenConversation(draft.bot)
        }
        .buttonStyle(TactilePressStyle(scale: 1, hoverCornerRadius: 6))
        .font(Typography.caption)
        .foregroundStyle(Palette.muted)

        Button {
          send()
        } label: {
          Label("Send", systemImage: "arrow.up.circle.fill")
            .font(Typography.meta.weight(.semibold))
            .opacity(draft.sending ? 0 : 1)
            .overlay { if draft.sending { ProgressView().controlSize(.small) } }
            .animation(TactileMotion.change(reduced: reduced), value: draft.sending)
        }
        .buttonStyle(.borderedProminent)
        .accessibilityLabel(draft.sending ? "Sending" : "Send")
        .disabled(!draft.canSend)
      }
    }
    .padding(16)
    .frame(width: 520)
    .botroomGlass(in: RoundedRectangle(cornerRadius: 16, style: .continuous), interactive: false)
    .scaleEffect(presentation.visible || reduced ? 1 : 0.98, anchor: .top)
    .animation(reduced ? nil : presentation.visible ? .easeOut(duration: presentation.duration) : .easeIn(duration: presentation.duration),
               value: presentation.visible)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Quick message to Botroom")
    .onAppear { focused = true }
    .onExitCommand { onClose() }
    .task(id: draft.sent) {
      guard let receipt = draft.sent else { return }
      try? await Task.sleep(for: .milliseconds(350))
      if !Task.isCancelled, draft.sent == receipt { onClose() }
    }
  }

  private var selectedBotName: String {
    bots.first(where: { $0.id == draft.bot })?.name ?? "Botroom"
  }

  private func attachClipboard() {
    guard let clip = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
          !clip.isEmpty else { return }
    draft.text = draft.text.isEmpty ? clip : draft.text + "\n\n\(clip)"
    focused = true
  }

  private func send() {
    let name = selectedBotName
    guard presentation.visible, let request = draft.begin(name: name) else { return }
    focused = true
    Task {
      let accepted = await onSend(request.bot, request.payload, request.id)
      if let cue = draft.finish(request, accepted: accepted), presentation.visible, presentation.window?.isKeyWindow == true {
        Haptics.play(cue)
      }
    }
  }
}
#endif
