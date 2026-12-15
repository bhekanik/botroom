#if os(macOS)
import AppKit
import BotroomCore
import BotroomDesign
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
    if let panel, panel.isVisible {
      close()
    } else {
      open(prefill: nil, botId: nil)
    }
  }

  func open(prefill: String? = nil, botId: String? = nil) {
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
    let contentView = QuickEntryView(
      bots: bots,
      initialBotId: selected,
      initialText: prefill ?? "",
      onSend: { [weak self] chosenBotId, text in
        guard let room = self?.roomProvider?() else { return false }
        let chatId = await room.sendQuickMessage(botId: chosenBotId, text: text)
        return chatId != nil
      },
      onOpenConversation: { [weak self] chosenBotId in
        guard let room = self?.roomProvider?() else { return }
        if let chatId = room.chatIds[chosenBotId] {
          self?.openBotHandler?(chosenBotId, chatId)
        }
        self?.close()
      },
      onClose: { [weak self] in
        self?.close()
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
    positionPanel(window)
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
  }

  func close() {
    panel?.orderOut(nil)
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

  private func positionPanel(_ window: NSPanel) {
    let screen = NSScreen.main ?? NSScreen.screens.first
    guard let frame = screen?.visibleFrame else { return }
    let x = frame.midX - window.frame.width / 2
    let y = frame.maxY - window.frame.height - 120
    window.setFrameOrigin(NSPoint(x: x, y: y))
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

private struct QuickEntryView: View {
  let bots: [RosterBot]
  let onSend: (String, String) async -> Bool
  let onOpenConversation: (String) -> Void
  let onClose: () -> Void

  @State private var selectedBotId: String
  @State private var text: String
  @State private var sending = false
  @State private var statusText: String?
  @FocusState private var focused: Bool

  init(
    bots: [RosterBot],
    initialBotId: String,
    initialText: String,
    onSend: @escaping (String, String) async -> Bool,
    onOpenConversation: @escaping (String) -> Void,
    onClose: @escaping () -> Void
  ) {
    self.bots = bots
    self.onSend = onSend
    self.onOpenConversation = onOpenConversation
    self.onClose = onClose
    _selectedBotId = State(initialValue: initialBotId)
    _text = State(initialValue: initialText)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(bots) { bot in
              Button {
                selectedBotId = bot.id
              } label: {
                Text(bot.name)
                  .font(Typography.caption)
                  .padding(.horizontal, 10)
                  .padding(.vertical, 5)
                  .background(
                    selectedBotId == bot.id ? Palette.primary : Palette.accent,
                    in: Capsule()
                  )
                  .foregroundStyle(selectedBotId == bot.id ? Palette.primaryForeground : Palette.foreground)
              }
              .buttonStyle(.plain)
            }
          }
        }
        Button(action: attachClipboard) {
          Label("Clipboard", systemImage: "doc.on.clipboard")
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
        }
        .buttonStyle(.plain)
      }

      TextField("Ask \(selectedBotName)…", text: $text, axis: .vertical)
        .textFieldStyle(.plain)
        .font(Typography.body)
        .lineLimit(2...6)
        .focused($focused)
        .onSubmit {
          if !sending { send() }
        }

      HStack {
        if let statusText {
          Text(statusText)
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
        } else {
          Text("Return to send · Esc to close")
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
        }
        Spacer()
        Button("Open chat") {
          onOpenConversation(selectedBotId)
        }
        .buttonStyle(.plain)
        .font(Typography.caption)
        .foregroundStyle(Palette.muted)

        Button {
          send()
        } label: {
          if sending {
            ProgressView().controlSize(.small)
          } else {
            Label("Send", systemImage: "arrow.up.circle.fill")
              .font(Typography.meta.weight(.semibold))
          }
        }
        .buttonStyle(.borderedProminent)
        .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
    .padding(16)
    .frame(width: 520)
    .botroomGlass(in: RoundedRectangle(cornerRadius: 16, style: .continuous), interactive: false)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Quick message to Botroom")
    .onAppear { focused = true }
    .onExitCommand { onClose() }
  }

  private var selectedBotName: String {
    bots.first(where: { $0.id == selectedBotId })?.name ?? "Botroom"
  }

  private func attachClipboard() {
    guard let clip = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
          !clip.isEmpty else { return }
    if text.isEmpty {
      text = clip
    } else {
      text += "\n\n\(clip)"
    }
  }

  private func send() {
    let payload = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !payload.isEmpty else { return }
    sending = true
    statusText = "Sending to \(selectedBotName)…"
    let target = selectedBotId
    Task {
      let ok = await onSend(target, payload)
      sending = false
      if ok {
        statusText = "Sent to \(selectedBotName)"
        try? await Task.sleep(for: .milliseconds(350))
        onClose()
      } else {
        statusText = "Could not send. Try again."
      }
    }
  }
}
#endif
