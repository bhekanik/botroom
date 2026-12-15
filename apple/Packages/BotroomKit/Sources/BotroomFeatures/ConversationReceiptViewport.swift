import BotroomCore
import BotroomDesign
import os
import SwiftUI
#if os(iOS)
import UIKit
typealias ReceiptView = UIView
#else
import AppKit
typealias ReceiptView = NSView
#endif

@MainActor final class ConversationReceiptViewport {
  private final class WeakView {
    weak var value: ReceiptView?
    init(_ value: ReceiptView) { self.value = value }
  }
  private weak var viewport: ReceiptView?
  private var messages: [String: WeakView] = [:]
  private var viewIDs: [ObjectIdentifier: String] = [:]
  private var settleTask: Task<Void, Never>?
  private var flushTask: Task<Void, Never>?
  private var accumulated: Set<String> = []
  private var lastSample: ContinuousClock.Instant?
  private var observers: [NSObjectProtocol] = []
  private var menuTracking = false
  private var coveredMessages: Set<String> = []
  var allowed: () -> Bool = { false }
  var visible: (Set<String>) -> Void = { _ in }
  var measureNow: (() -> Set<String>?)?
  var settleDelay: Duration = .milliseconds(250)
  var flushDelay: Duration = .milliseconds(250)
  var sampleInterval: Duration = .milliseconds(50)
  var registeredMessageIDs: Set<String> { Set(messages.keys) }

  func register(_ view: ReceiptView, messageID: String?) {
    if let messageID {
      if view.window == nil, let existing = messages[messageID]?.value, existing !== view, existing.window != nil {
        return
      }
      let key = ObjectIdentifier(view)
      if let previous = viewIDs[key], previous != messageID, messages[previous]?.value === view {
        messages.removeValue(forKey: previous)
      }
      viewIDs[key] = messageID
      messages[messageID] = WeakView(view)
    } else {
      viewport = view
    }
    schedule()
  }

  func unregister(_ view: ReceiptView) {
    let key = ObjectIdentifier(view)
    if let previous = viewIDs.removeValue(forKey: key), messages[previous]?.value === view {
      messages.removeValue(forKey: previous)
    }
    if viewport === view { viewport = nil }
  }

  func cover(_ covered: Bool, messageID: String) {
    if covered {
      coveredMessages.insert(messageID)
      accumulated = []
      flushTask?.cancel()
      flushTask = nil
    } else {
      coveredMessages.remove(messageID)
    }
    schedule()
  }

  func start() {
    guard observers.isEmpty else { return }
    #if os(iOS)
    let names: [Notification.Name] = [UIApplication.didBecomeActiveNotification, UIApplication.willResignActiveNotification]
    #else
    let names: [Notification.Name] = [NSApplication.didBecomeActiveNotification, NSApplication.didResignActiveNotification,
                                      NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification,
                                      NSWindow.didChangeOcclusionStateNotification, NSWindow.didEndSheetNotification]
    observers.append(NotificationCenter.default.addObserver(forName: NSMenu.didBeginTrackingNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in self?.menuTracking = true; self?.schedule() }
    })
    observers.append(NotificationCenter.default.addObserver(forName: NSMenu.didEndTrackingNotification, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in self?.menuTracking = false; self?.schedule() }
    })
    #endif
    for name in names {
      observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        Task { @MainActor in self?.schedule() }
      })
    }
    schedule()
  }

  func stop() {
    settleTask?.cancel()
    settleTask = nil
    flushTask?.cancel()
    flushTask = nil
    accumulated = []
    lastSample = nil
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    coveredMessages = []
    menuTracking = false
    allowed = { false }
    visible = { _ in }
  }

  func sample(force: Bool = false) {
    let now = ContinuousClock.now
    if !force, let lastSample, now - lastSample < sampleInterval { return }
    lastSample = now
    guard let ids = measureVisible(), !ids.isEmpty else { return }
    accumulated.formUnion(ids)
    ensureFlushScheduled()
  }

  func flush() {
    lastSample = .now
    if let ids = measureVisible() { accumulated.formUnion(ids) }
    deliverAccumulated()
  }

  func schedule() {
    settleTask?.cancel()
    let delay = settleDelay
    settleTask = Task { [weak self] in
      do { try await Task.sleep(for: delay) } catch { return }
      guard let self, !Task.isCancelled else { return }
      if let ids = self.measureVisible() { self.accumulated.formUnion(ids) }
      self.deliverAccumulated()
    }
  }

  private func ensureFlushScheduled() {
    guard flushTask == nil else { return }
    let delay = flushDelay
    flushTask = Task { [weak self] in
      do { try await Task.sleep(for: delay) } catch { return }
      guard let self, !Task.isCancelled else { return }
      self.deliverAccumulated()
    }
  }

  private func deliverAccumulated() {
    flushTask?.cancel()
    flushTask = nil
    guard allowed(), coveredMessages.isEmpty else {
      accumulated = []
      return
    }
    let ids = accumulated
    accumulated = []
    guard !ids.isEmpty else { return }
    visible(ids)
  }

  private func measureVisible() -> Set<String>? {
    guard allowed(), coveredMessages.isEmpty else { return nil }
    if let measureNow { return measureNow() }
    guard let viewport, let window = viewport.window else { return nil }
    #if os(iOS)
    guard window.isKeyWindow, window.windowScene?.activationState == .foregroundActive,
          !hasPresentation(window.rootViewController) else { return nil }
    #else
    guard NSApp.isActive, window.isKeyWindow, window.occlusionState.contains(.visible),
          window.isVisible, !window.isMiniaturized, window.attachedSheet == nil, window.sheets.isEmpty,
          NSApp.modalWindow == nil, !menuTracking, !(window.childWindows ?? []).contains(where: \.isVisible) else { return nil }
    #endif
    var ids: Set<String> = []
    messages = messages.filter { $0.value.value != nil }
    let liveViews = Set(messages.values.compactMap(\.value).map(ObjectIdentifier.init))
    viewIDs = viewIDs.filter { liveViews.contains($0.key) }
    for (id, weakView) in messages {
      guard let view = weakView.value, view.window === window, !view.isHidden else { continue }
      var clip = viewport.bounds
      #if os(iOS)
      var ancestor: UIView? = view
      var hidden = false
      while let current = ancestor {
        if current.isHidden || current.alpha == 0 { hidden = true; break }
        if current.clipsToBounds { clip = clip.intersection(current.convert(current.bounds, to: viewport)) }
        ancestor = current.superview
      }
      guard !hidden else { continue }
      #else
      guard !view.isHiddenOrHasHiddenAncestor, view.alphaValue > 0 else { continue }
      clip = clip.intersection(view.convert(view.visibleRect, to: viewport))
      #endif
      #if DEBUG && os(macOS)
      if ProcessInfo.processInfo.environment["BOTROOM_UNREAD_LAYOUT_TRACE"] == "1", id == "401/0" {
        BotroomLog.diagnostics.debug("UNREAD-RECEIPT id=\(id, privacy: .private) key=\(window.isKeyWindow, privacy: .public)")
      }
      #endif
      if ReplyVisibility.containsEnough(of: view.convert(view.bounds, to: viewport), in: clip) { ids.insert(id) }
    }
    return ids
  }

  #if os(iOS)
  private func hasPresentation(_ controller: UIViewController?) -> Bool {
    guard let controller else { return false }
    return controller.presentedViewController != nil || controller.children.contains { hasPresentation($0) }
  }
  #endif
}

enum ReplyVisibility {
  static func containsEnough(of message: CGRect, in viewport: CGRect) -> Bool {
    guard message.width > 0, message.height > 0, viewport.width > 0, viewport.height > 0,
          [message.minX, message.minY, message.maxX, message.maxY, viewport.minX, viewport.minY, viewport.maxX, viewport.maxY].allSatisfy(\.isFinite) else { return false }
    let intersection = message.intersection(viewport)
    return !intersection.isNull && intersection.width > 0 && intersection.height >= min(48, message.height)
  }
}

struct ConversationReceiptProbe {
  let measurements: ConversationReceiptViewport
  var messageID: String?
}

#if os(iOS)
extension ConversationReceiptProbe: UIViewRepresentable {
  func makeUIView(context: Context) -> ProbeView {
    let view = ProbeView()
    view.isUserInteractionEnabled = false
    return view
  }
  func updateUIView(_ view: ProbeView, context: Context) {
    view.changed = { [weak measurements, weak view] in
      if let view { measurements?.register(view, messageID: messageID) }
    }
    view.dismantle = { [weak measurements, weak view] in
      if let view { measurements?.unregister(view) }
    }
    view.changed?()
  }
  static func dismantleUIView(_ view: ProbeView, coordinator: ()) {
    view.teardown()
  }

  final class ProbeView: UIView {
    var changed: (() -> Void)?
    var dismantle: (() -> Void)?
    func teardown() {
      changed = nil
      let action = dismantle
      dismantle = nil
      action?()
    }
    override func layoutSubviews() { super.layoutSubviews(); if window != nil { changed?() } }
    override func didMoveToWindow() { super.didMoveToWindow(); if window != nil { changed?() } }
  }
}
#else
extension ConversationReceiptProbe: NSViewRepresentable {
  func makeNSView(context: Context) -> ProbeView { ProbeView() }
  func updateNSView(_ view: ProbeView, context: Context) {
    view.changed = { [weak measurements, weak view] in
      if let view { measurements?.register(view, messageID: messageID) }
    }
    view.dismantle = { [weak measurements, weak view] in
      if let view { measurements?.unregister(view) }
    }
    view.changed?()
  }
  static func dismantleNSView(_ view: ProbeView, coordinator: ()) {
    view.teardown()
  }

  final class ProbeView: NSView {
    var changed: (() -> Void)?
    var dismantle: (() -> Void)?
    func teardown() {
      changed = nil
      let action = dismantle
      dismantle = nil
      action?()
    }
    override func layout() { super.layout(); if window != nil { changed?() } }
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window != nil { changed?() } }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
  }
}
#endif

struct NewMessagesDivider: View {
  var body: some View {
    HStack(spacing: 10) {
      Rectangle().frame(height: 1)
      Text(Copy.newMessages).font(Typography.caption).fixedSize(horizontal: false, vertical: true).layoutPriority(1)
      Rectangle().frame(height: 1)
    }
    .foregroundStyle(Palette.info)
    .padding(.vertical, 10)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
    .accessibilityIdentifier("conversation.newMessages")
  }
}
