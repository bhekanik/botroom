// Adapted from Textual PR 90 at e7e269ff3f5ae21eae1ee5cfab4931dc15c278b3 (MIT): ../Textual/LICENSE.
#if os(iOS) && !targetEnvironment(macCatalyst)
  import SwiftUI
  import UIKit

  @MainActor
  final class MessageSizingWindow<RootViewController: UIViewController> {
    let rootViewController: RootViewController
    private let window: UIWindow

    init(_ rootViewController: RootViewController, size: CGSize = CGSize(width: 390, height: 844)) {
      self.rootViewController = rootViewController
      self.window = UIWindow(frame: CGRect(origin: .zero, size: size))
      self.window.rootViewController = rootViewController
      self.window.isHidden = false
      settle()
    }

    deinit {
      let window = window
      MainActor.assumeIsolated {
        window.isHidden = true
      }
    }

    func settle() {
      for _ in 0..<4 {
        while CFRunLoopRunInMode(.defaultMode, 0, true) == .handledSource {}
        rootViewController.view.setNeedsLayout()
        rootViewController.view.layoutIfNeeded()
      }
    }

    var scrollView: UIScrollView? {
      Self.firstScrollView(in: rootViewController.view)
    }

    private static func firstScrollView(in view: UIView) -> UIScrollView? {
      if let scrollView = view as? UIScrollView {
        return scrollView
      }
      return view.subviews.lazy.compactMap(firstScrollView(in:)).first
    }
  }

  extension MessageSizingWindow {
    convenience init<Content: View>(_ content: Content)
    where RootViewController == UIHostingController<Content> {
      self.init(UIHostingController(rootView: content))
    }
  }
#endif
