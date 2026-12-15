#if DEBUG && os(macOS)
import AppKit
import BotroomDesign
import BotroomCore
import SwiftUI

struct MacTranscriptScrollCapture: NSViewRepresentable {
  let probe: TranscriptScrollProbe
  let conversation: ConversationStore
  func makeNSView(context: Context) -> CaptureView { CaptureView(probe: probe, conversation: conversation) }
  func updateNSView(_ view: CaptureView, context: Context) {}

  @MainActor final class CaptureView: NSView {
    struct Row: Encodable { var y: Double; var height: Double }
    struct Sample: Encodable {
      var time: Double
      var wheel: Double
      var user: Bool
      var phase: String
      var offset: Double
      var contentHeight: Double
      var rows: [String: Row]
      var renderedCount: Int
      var messageCount: Int
      var firstID: String?
    }
    struct Event: Encodable { var time: Double; var delta: Double; var precise: Bool; var phase: UInt; var momentum: UInt }
    struct Report: Encodable { var fixedRows: Bool; var samples: [Sample]; var events: [Event] }
    let probe: TranscriptScrollProbe
    let conversation: ConversationStore
    private var monitor: Any?
    private var timer: Timer?
    private var finish: Task<Void, Never>?
    private var started = 0.0
    private var wheel = 0.0
    private var samples: [Sample] = []
    private var events: [Event] = []
    private weak var scroll: NSScrollView?
    private var driver: Task<Void, Never>?
    private var saveFailed = false

    init(probe: TranscriptScrollProbe, conversation: ConversationStore) {
      self.probe = probe
      self.conversation = conversation
      super.init(frame: .zero)
    }
    required init?(coder: NSCoder) { nil }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      if let monitor { NSEvent.removeMonitor(monitor); self.monitor = nil }
      guard window != nil else { stop(); return }
      monitor = NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
        let consumed = MainActor.assumeIsolated {
          if event.cgEvent?.getIntegerValueField(.eventSourceUserData) == 0xB070,
             ProcessInfo.processInfo.arguments.contains("--scroll-stability-drive"),
             let content = self?.window?.contentView,
             let scroll = self?.scrollViews(content).max(by: { $0.bounds.width < $1.bounds.width }) {
            self?.receive(event)
            scroll.scrollWheel(with: event)
            return true
          }
          self?.receive(event)
          return false
        }
        return consumed ? nil : event
      }
      if ProcessInfo.processInfo.arguments.contains("--scroll-stability-drive"), driver == nil {
        driver = Task { [weak self] in
          try? await Task.sleep(for: .seconds(2))
          await self?.drive()
        }
      }
    }

    private func drive() async {
      guard let window, let content = window.contentView else { return }
      let paging = ProcessInfo.processInfo.arguments.contains("--scroll-stability-near-earlier")
      let steps = paging ? 180 : 100
      let delta: Int32 = paging ? 120 : 12
      sendWheel(delta: 0, phase: .began, window: window, content: content)
      try? await Task.sleep(for: .milliseconds(100))
      let initialCount = conversation.window?.messages.count ?? 0
      var pageStep: Int?
      var results: [[String: Double]] = []
      for step in 0..<steps {
        guard let viewport = probe.viewportFrame,
              let row = probe.rowFrames.filter({ $0.value.intersects(viewport) })
                .min(by: { abs($0.value.midY - viewport.midY) < abs($1.value.midY - viewport.midY) }) else { break }
        sendWheel(delta: delta, phase: .changed, window: window, content: content)
        try? await Task.sleep(for: .milliseconds(40))
        if let after = probe.rowFrames[row.key] {
          results.append(["step": Double(step), "residual": after.minY - row.value.minY - Double(delta),
                          "heightChange": after.height - row.value.height,
                          "user": probe.userPosition?() == true ? 1 : 0])
        }
        if paging, (conversation.window?.messages.count ?? 0) > initialCount {
          pageStep = step
          break
        }
      }
      sendWheel(delta: 0, phase: .ended, window: window, content: content)
      try? await Task.sleep(for: .milliseconds(1500))
      let path = ProcessInfo.processInfo.environment["BOTROOM_SCROLL_CHECK_OUTPUT"]
      if let path {
        do {
          let data = try JSONSerialization.data(withJSONObject: results, options: .prettyPrinted)
          try data.write(to: URL(filePath: path + ".driver.json"), options: .atomic)
        } catch { saveFailed = true; print("[mac-scroll-check] save failed: \(error)") }
      }
      if ProcessInfo.processInfo.arguments.contains("--scroll-stability-drive") {
        stop()
        let worst = results.map { abs($0["residual"] ?? 0) }.max() ?? .infinity
        var gaps = 0
        var idleResidual = 0.0
        for (before, after) in zip(samples, samples.dropFirst()) {
          let shared = Set(before.rows.keys).intersection(after.rows.keys)
          if shared.isEmpty, !before.rows.isEmpty, !after.rows.isEmpty { gaps += 1 }
          if before.phase == "idle", after.phase == "idle", before.wheel == after.wheel {
            for id in shared {
              if let first = before.rows[id], let second = after.rows[id] {
                idleResidual = max(idleResidual, abs(second.y - first.y))
              }
            }
          }
        }
        print("[mac-scroll-check] samples=\(results.count) maximumResidual=\(worst) continuityGaps=\(gaps) maximumIdleResidual=\(idleResidual) pageReceived=\(pageStep != nil)")
        let pageVisible = (samples.last?.renderedCount ?? 0) > initialCount
        let passed = paging ? pageStep != nil && pageVisible && results.count > 10 : results.count == steps
        var jumpPassed = true
        if ProcessInfo.processInfo.arguments.contains("--scroll-stability-jump") {
          if let scroll, let jump = probe.jump {
            let before = (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.maxY + scroll.contentInsets.bottom
            jump()
            try? await Task.sleep(for: .seconds(1))
            let after = (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.maxY + scroll.contentInsets.bottom
            jumpPassed = before > scroll.bounds.height && after < 80 && probe.jumpVisible?() == false
            print("[mac-jump-check] before=\(before) after=\(after) phase=\(probe.phase) passed=\(jumpPassed)")
            if let path {
              do {
                try JSONSerialization.data(withJSONObject: ["before": before, "after": after, "passed": jumpPassed], options: .prettyPrinted)
                  .write(to: URL(filePath: path + ".jump.json"), options: .atomic)
              } catch { saveFailed = true; print("[mac-jump-check] save failed: \(error)") }
            }
          } else { jumpPassed = false }
        }
        exit(passed && jumpPassed && !saveFailed && samples.last?.phase == "idle" && worst <= 1 && gaps == 0 && idleResidual <= 1 ? 0 : 1)
      }
    }

    private func sendWheel(delta: Int32, phase: CGScrollPhase, window: NSWindow, content: NSView) {
      guard let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: delta, wheel2: 0, wheel3: 0),
            let screen = NSScreen.screens.first else { return }
      let point = window.convertPoint(toScreen: content.convert(NSPoint(x: content.bounds.midX, y: content.bounds.midY), to: nil))
      event.location = CGPoint(x: point.x, y: screen.frame.maxY - point.y)
      event.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(phase.rawValue))
      event.setIntegerValueField(.eventSourceUserData, value: 0xB070)
      event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window.windowNumber))
      event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window.windowNumber))
      event.postToPid(getpid())
    }

    private func receive(_ event: NSEvent) {
      guard event.window === window || event.window == nil else { return }
      if timer == nil {
        started = ProcessInfo.processInfo.systemUptime
        wheel = 0
        samples = []
        events = []
        if let content = window?.contentView { scroll = scrollViews(content).max { $0.bounds.width < $1.bounds.width } }
        sample()
        let timer = Timer(timeInterval: 1 / 60, repeats: true) { [weak self] _ in
          MainActor.assumeIsolated { self?.sample() }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
      }
      wheel += event.scrollingDeltaY
      events.append(Event(time: ProcessInfo.processInfo.systemUptime - started, delta: event.scrollingDeltaY,
                          precise: event.hasPreciseScrollingDeltas, phase: event.phase.rawValue, momentum: event.momentumPhase.rawValue))
      finish?.cancel()
      finish = Task { [weak self] in
        do { try await Task.sleep(for: .milliseconds(ProcessInfo.processInfo.arguments.contains("--scroll-stability-drive") ? 2000 : 600)) } catch { return }
        self?.stop()
      }
    }

    private func sample() {
      guard let viewport = probe.viewportFrame, samples.count < 2_000 else { return }
      let rows = probe.rowFrames.filter { $0.value.intersects(viewport) }.mapValues { Row(y: $0.minY - viewport.minY, height: $0.height) }
      samples.append(Sample(time: ProcessInfo.processInfo.systemUptime - started, wheel: wheel,
                            user: probe.userPosition?() ?? false, phase: String(describing: probe.phase), offset: Double(scroll?.contentView.bounds.origin.y ?? 0),
                            contentHeight: Double(scroll?.documentView?.frame.height ?? 0), rows: rows,
                            renderedCount: probe.renderedCount?() ?? 0,
                            messageCount: conversation.window?.messages.count ?? 0,
                            firstID: conversation.window?.messages.first?.id))
    }

    private func stop() {
      finish?.cancel()
      finish = nil
      guard let timer else { return }
      sample()
      timer.invalidate()
      self.timer = nil
      let file = (ProcessInfo.processInfo.environment["BOTROOM_SCROLL_CHECK_OUTPUT"]).map { URL(filePath: $0) }
        ?? FileManager.default.temporaryDirectory.appending(path: "botroom-mac-scroll-stability.json")
      do {
        try JSONEncoder().encode(Report(fixedRows: probe.fixedRowHeight != nil, samples: samples, events: events)).write(to: file, options: .atomic)
        NSLog("[mac-scroll-capture] samples=%d events=%d file=%@", samples.count, events.count, file.path)
      } catch { saveFailed = true; NSLog("[mac-scroll-capture] save failed: %@", String(describing: error)) }
    }

    private func scrollViews(_ view: NSView) -> [NSScrollView] {
      view.subviews.flatMap { child in (child as? NSScrollView).map { [$0] } ?? [] } + view.subviews.flatMap(scrollViews)
    }
  }
}

@MainActor public func runMacTranscriptScrollCheck() {
  Typography.registerFonts()
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  let fixed = ConversationScrollFixture.fixedRows
  let x = ProcessInfo.processInfo.environment["BOTROOM_SCROLL_CHECK_X"].flatMap(Double.init) ?? (fixed ? 1600 : 2400)
  let window = NSWindow(contentRect: NSRect(x: x, y: 100, width: 800, height: 700), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
  window.title = ProcessInfo.processInfo.environment["BOTROOM_SCROLL_CHECK_TITLE"] ?? (fixed ? "Botroom scroll check: Fixed rows" : "Botroom scroll check: Message rows")
  let host = NSHostingView(rootView: ConversationScrollFixture())
  host.sizingOptions = []
  window.contentView = host
  if ProcessInfo.processInfo.environment["BOTROOM_SCROLL_CHECK_OFFSCREEN"] == "1" {
    window.setFrameOrigin(NSPoint(x: 10000, y: 100))
    window.orderBack(nil)
  } else {
    window.makeKeyAndOrderFront(nil)
    app.activate()
  }
  if ProcessInfo.processInfo.arguments.contains("--scroll-stability-drive") {
    DispatchQueue.global().asyncAfter(deadline: .now() + 20) { exit(2) }
  }
  app.run()
}

#endif
