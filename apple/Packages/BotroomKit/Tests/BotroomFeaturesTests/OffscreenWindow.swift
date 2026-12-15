#if os(macOS)
import AppKit
import SwiftUI
import Testing

final class OffscreenWindow: NSWindow {
  static let origin = NSPoint(x: -30_000, y: -30_000)

  override init(contentRect: NSRect, styleMask: NSWindow.StyleMask, backing: NSWindow.BackingStoreType, defer flag: Bool) {
    NSApplication.shared.setActivationPolicy(.accessory)
    super.init(contentRect: NSRect(origin: Self.origin, size: contentRect.size), styleMask: styleMask, backing: backing, defer: flag)
    isReleasedWhenClosed = false
    animationBehavior = .none
    alphaValue = 0
    ignoresMouseEvents = true
    level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)) - 1)
    collectionBehavior = [.transient, .ignoresCycle, .stationary]
    moved = NotificationCenter.default.addObserver(forName: NSWindow.didMoveNotification, object: self, queue: nil) { [weak self] _ in
      MainActor.assumeIsolated { self?.goBack() }
    }
  }

  deinit { if let moved { NotificationCenter.default.removeObserver(moved) } }

  private nonisolated(unsafe) var moved: (any NSObjectProtocol)?

  private func goBack() {
    if frame.origin != Self.origin { super.setFrameOrigin(Self.origin) }
  }

  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }

  override func setFrame(_ frameRect: NSRect, display flag: Bool) {
    super.setFrame(NSRect(origin: Self.origin, size: frameRect.size), display: flag)
  }

  override func setFrameOrigin(_ point: NSPoint) { super.setFrameOrigin(Self.origin) }
  override func center() {}
}

@MainActor @Suite struct OffscreenWindowTests {
  @Test func aTestWindowStaysOffEveryScreen() {
    let window = OffscreenWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 400), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    defer { window.orderOut(nil) }
    window.orderFront(nil)
    window.setFrame(NSRect(x: 10, y: 10, width: 700, height: 500), display: true)
    window.setFrameOrigin(.zero)
    window.center()
    #expect(NSScreen.screens.allSatisfy { !$0.frame.intersects(window.frame) })
    #expect(window.frame.size == NSSize(width: 700, height: 500))
    #expect(window.alphaValue == 0 && window.ignoresMouseEvents)
  }
}

@MainActor final class TestPreferences {
  let store: UserDefaults
  private let name = "botroom-test-\(UUID().uuidString)"

  init() { store = UserDefaults(suiteName: name)! }

  func remove() { store.removePersistentDomain(forName: name) }
}
#endif
