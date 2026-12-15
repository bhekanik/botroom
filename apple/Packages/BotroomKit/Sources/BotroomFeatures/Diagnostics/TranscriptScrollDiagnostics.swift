#if DEBUG && os(iOS)
import UIKit

@MainActor final class TranscriptScrollDiagnostics: NSObject {
  static let enabled = ConversationScrollFixture.measuring
  private weak var scroll: UIScrollView?
  private var link: CADisplayLink?
  private var frames: [[Double]] = []
  private var configurations = 0
  private var updates = 0
  private var corrections = 0
  private var started = 0.0
  private var startedWallTime = 0.0
  private var reports: [[String: Any]] = []
  private var startWait: Task<Void, Never>?
  private var automatic: (start: CGFloat, distance: CGFloat, duration: Double, completion: () -> Void)?

  func waitForStart(_ scroll: UIScrollView, completion: @escaping () -> Void) {
    startWait?.cancel()
    startWait = Task { [weak self, weak scroll] in
      let signal = FileManager.default.temporaryDirectory.appending(path: "botroom-scroll-benchmark.start")
      while !Task.isCancelled {
        guard let self, let scroll else { return }
        if FileManager.default.fileExists(atPath: signal.path) {
          self.startWait = nil
          self.runAutomatic(scroll, completion: completion)
          return
        }
        do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
      }
    }
  }

  private func runAutomatic(_ scroll: UIScrollView, completion: @escaping () -> Void) {
    begin(scroll)
    automatic = (scroll.contentOffset.y, min(6_000, scroll.contentOffset.y + scroll.adjustedContentInset.top),
                 ProcessInfo.processInfo.arguments.contains("--scroll-benchmark-profile") ? 30 : 6, completion)
  }

  func begin(_ scroll: UIScrollView) {
    end()
    self.scroll = scroll
    frames = []
    configurations = 0
    updates = 0
    corrections = 0
    started = CACurrentMediaTime()
    startedWallTime = Date().timeIntervalSince1970
    let link = CADisplayLink(target: self, selector: #selector(frame))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 60, preferred: 60)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  func configured() { if link != nil { configurations += 1 } }
  func updated() { if link != nil { updates += 1 } }
  func corrected() { if link != nil { corrections += 1 } }

  @objc private func frame() {
    guard let scroll, frames.count < 2_000 else { return }
    let elapsed = CACurrentMediaTime() - started
    if let automatic {
      let progress = min(elapsed / automatic.duration, 1)
      let distance = automatic.distance * (1 - cos(elapsed / 6 * .pi * 2)) / 2
      scroll.setContentOffset(CGPoint(x: 0, y: automatic.start - distance), animated: false)
      if progress == 1 {
        self.automatic = nil
        end()
        automatic.completion()
        return
      }
    }
    frames.append([elapsed, scroll.contentOffset.y, scroll.contentSize.height,
                   scroll.isTracking ? 1 : 0, scroll.isDragging ? 1 : 0, scroll.isDecelerating ? 1 : 0])
  }

  func end() {
    startWait?.cancel()
    startWait = nil
    guard let link else { return }
    link.invalidate()
    self.link = nil
    guard !frames.isEmpty else { return }
    let gaps = zip(frames.dropFirst(), frames).map { $0[0] - $1[0] }
    let variant = ProcessInfo.processInfo.arguments.contains("--scroll-benchmark-inline") ? "inline"
      : ProcessInfo.processInfo.arguments.contains("--scroll-benchmark-original-tables") ? "original" : "current"
    let report: [String: Any] = ["protocolVersion": 2, "variant": variant, "startedWallTime": startedWallTime,
                                 "frames": frames, "maximumGap": gaps.max() ?? 0,
                                 "configurations": configurations, "updates": updates, "corrections": corrections]
    reports.append(report)
    let url = FileManager.default.temporaryDirectory.appending(path: "botroom-scroll-trace.json")
    do {
      try JSONSerialization.data(withJSONObject: reports).write(to: url, options: .atomic)
      print("[conversation-scroll-benchmark] frames=\(frames.count) maximumGap=\(gaps.max() ?? 0) configurations=\(configurations) updates=\(updates) corrections=\(corrections) trace=\(url.path)")
    } catch { print("[conversation-scroll-benchmark] trace write failed: \(error)") }
  }
}
#endif
