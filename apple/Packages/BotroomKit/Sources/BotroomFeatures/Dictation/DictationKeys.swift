#if os(macOS)
import AppKit
import BotroomCore
import SwiftUI

struct DictationKeys: NSViewRepresentable {
  let store: DictationStore
  let draft: DictationDraft
  let enabled: Bool

  func makeNSView(context: Context) -> DictationKeyWatcher { DictationKeyWatcher() }

  func updateNSView(_ view: DictationKeyWatcher, context: Context) {
    view.store = store
    view.draft = draft
    view.enabled = enabled && !context.environment.conversationCovered
  }

  static func dismantleNSView(_ view: DictationKeyWatcher, coordinator: ()) { view.stopWatching() }
}

struct DictationCommand {
  let recording: Bool
  let enabled: Bool
  let toggle: () -> Void
}

private enum DictationCommandKey: FocusedValueKey { typealias Value = DictationCommand }

extension FocusedValues {
  var dictationCommand: DictationCommand? {
    get { self[DictationCommandKey.self] }
    set { self[DictationCommandKey.self] = newValue }
  }
}

struct DictationMenuItem: ViewModifier {
  let store: DictationStore
  let draft: DictationDraft
  let enabled: Bool
  @Environment(\.conversationCovered) private var covered

  func body(content: Content) -> some View {
    let recording = store.phase == .recording
    content.focusedSceneValue(\.dictationCommand, enabled && !covered
      ? DictationCommand(recording: recording, enabled: recording || store.canStart(draft.botId)) { store.toggle(draft) }
      : nil)
  }
}

final class DictationKeyWatcher: NSView {
  var store: DictationStore?
  var draft: DictationDraft?
  var enabled = true
  private var monitor: Any?
  private var resigned: (any NSObjectProtocol)?
  private var holding = false

  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    stopWatching()
    guard window != nil else { return }
    monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp, .flagsChanged]) { [weak self] event in
      guard let self, event.window === self.window, self.handle(event) else { return event }
      return nil
    }
    resigned = NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.letGo() }
    }
  }

  func stopWatching() {
    if let monitor { NSEvent.removeMonitor(monitor) }
    if let resigned { NotificationCenter.default.removeObserver(resigned) }
    monitor = nil
    resigned = nil
    letGo()
  }

  func handle(_ event: NSEvent) -> Bool {
    guard let store, let draft else { return false }
    let modifiers = event.modifierFlags.intersection([.command, .shift, .option, .control])
    switch event.type {
    case .keyDown:
      if event.keyCode == 53, modifiers.isEmpty, store.active, !composing {
        store.cancel()
        return true
      }
      guard modifiers == .command, isD(event) else { return false }
      if !event.isARepeat, enabled {
        holding = true
        store.press(draft)
      }
      return enabled
    case .keyUp:
      guard holding, isD(event) else { return false }
      letGo()
      return true
    case .flagsChanged:
      if holding, !modifiers.contains(.command) { letGo() }
      return false
    default: return false
    }
  }

  private var composing: Bool { (window?.firstResponder as? NSTextView)?.hasMarkedText() == true }

  private func isD(_ event: NSEvent) -> Bool { event.charactersIgnoringModifiers?.lowercased() == "d" }

  private func letGo() {
    guard holding else { return }
    holding = false
    store?.release()
  }
}
#endif
