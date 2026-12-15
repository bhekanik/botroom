#if os(macOS)
import AppKit
import BotroomCore
import CoreGraphics
import Observation

@MainActor
@Observable
public final class MacPresenceMonitor {
  public private(set) var presence: StreamPresence?

  @ObservationIgnored private var activity = MacActivity(windowKey: true, screenLocked: false, asleep: false, idleSeconds: 0)
  @ObservationIgnored private var tokens: [(NotificationCenter, NSObjectProtocol)] = []
  @ObservationIgnored private var timer: Timer?

  static let pollInterval: TimeInterval = 15

  public init() {}

  public func start() {
    guard tokens.isEmpty else { return }
    let app = NotificationCenter.default
    let workspace = NSWorkspace.shared.notificationCenter
    let distributed = DistributedNotificationCenter.default()
    observe(app, NSApplication.didBecomeActiveNotification) { _ in }
    observe(app, NSApplication.didResignActiveNotification) { _ in }
    observe(app, NSWindow.didBecomeKeyNotification) { _ in }
    observe(app, NSWindow.didResignKeyNotification) { _ in }
    observe(distributed, Notification.Name("com.apple.screenIsLocked")) { $0.activity.screenLocked = true }
    observe(distributed, Notification.Name("com.apple.screenIsUnlocked")) { $0.activity.screenLocked = false }
    observe(workspace, NSWorkspace.willSleepNotification) { $0.activity.asleep = true }
    observe(workspace, NSWorkspace.didWakeNotification) { $0.activity.asleep = false }
    observe(workspace, NSWorkspace.screensDidSleepNotification) { $0.activity.asleep = true }
    observe(workspace, NSWorkspace.screensDidWakeNotification) { $0.activity.asleep = false }
    timer = Timer.scheduledTimer(withTimeInterval: Self.pollInterval, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.update() }
    }
    update()
  }

  private func observe(_ center: NotificationCenter, _ name: Notification.Name, _ change: @escaping @MainActor (MacPresenceMonitor) -> Void) {
    let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        change(self)
        self.update()
      }
    }
    tokens.append((center, token))
  }

  private func update() {
    let app: NSApplication? = NSApp
    activity.windowKey = app?.isActive == true && app?.keyWindow != nil
    activity.idleSeconds = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
    let next = activity.presence
    if next != presence { presence = next }
  }
}
#endif
