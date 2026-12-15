#if DEBUG && os(macOS)
import AppKit
import SwiftUI

struct NativeDesignWindow: NSViewRepresentable {
  var revision = 0
  func makeNSView(context: Context) -> Probe { Probe() }
  func updateNSView(_ view: Probe, context: Context) { view.revision = revision; view.configure() }

  final class Probe: NSView {
    var revision = 0
    private var configuredRevision: Int?
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); configure() }
    override func layout() { super.layout(); configure() }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func configure() {
      guard configuredRevision != revision, let window,
            ProcessInfo.processInfo.arguments.contains("--conversation-unread-window") else { return }
      configuredRevision = revision
      DispatchQueue.main.async { [weak window] in
        guard let window, let screen = NSScreen.screens.first else { return }
        var frame = window.frame
        let available = screen.visibleFrame
        frame.size = NSSize(width: min(1440, available.width), height: min(900, available.height))
        window.setFrame(frame, display: true)
        window.setFrameOrigin(NSPoint(x: available.midX - window.frame.width / 2,
                                      y: available.midY - window.frame.height / 2))
        NSLog("%@", "UNREAD-FIXTURE-WINDOW requested=\(frame) actual=\(window.frame) min=\(window.minSize) contentMin=\(window.contentMinSize)")
      }
    }
  }
}
#endif
