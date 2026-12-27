import BotroomCore
import Foundation
import Observation
import WebKit

@MainActor @Observable final class LiveScreenController: NSObject, WKNavigationDelegate, WKUIDelegate {
  enum Phase: Equatable { case idle, reading, showing, refused(String) }

  static let bridge = "botroomView"

  private(set) var phase: Phase = .idle
  private(set) var ended: String?
  private(set) var endedBusy = false
  private(set) var target: LiveTarget?
  @ObservationIgnored private(set) var view: WKWebView?
  @ObservationIgnored private let access: LiveScreenAccess
  @ObservationIgnored private let signedOut: @MainActor () -> Void
  @ObservationIgnored private var socket: LiveSocket?
  @ObservationIgnored private var relay = LiveRelay()
  @ObservationIgnored private var generation = 0
  @ObservationIgnored private var pendingTake = false

  var chatId: String { access.chatId }

  init(access: LiveScreenAccess, signedOut: @escaping @MainActor () -> Void) {
    self.access = access
    self.signedOut = signedOut
  }

  static func configuration(bridge: WKScriptMessageHandler) -> WKWebViewConfiguration {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.preferences.isElementFullscreenEnabled = false
    configuration.defaultWebpagePreferences.allowsContentJavaScript = true
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    configuration.allowsAirPlayForMediaPlayback = false
    configuration.userContentController.add(bridge, contentWorld: .page, name: Self.bridge)
    #if os(iOS)
    configuration.dataDetectorTypes = []
    #endif
    return configuration
  }

  func show(_ next: LiveTarget?) async {
    guard next != target || phase == .idle else { return }
    stop()
    target = next
    guard let next else { return }
    generation &+= 1
    let started = generation
    phase = .reading
    let reply = await access.document()
    guard started == generation, target == next else { return }
    switch reply {
    case .signedOut: phase = .idle; signedOut()
    case .refused(let words): phase = .refused(words)
    case .document(let document): load(document)
    }
  }

  func reopen(take: Bool = false) async {
    let shown = target
    target = nil
    phase = .idle
    pendingTake = take
    await show(shown)
  }

  func stop() {
    generation &+= 1
    socket?.close()
    socket = nil
    relay.ended()
    ended = nil
    endedBusy = false
    if let view {
      view.stopLoading()
      view.navigationDelegate = nil
      view.uiDelegate = nil
      view.configuration.userContentController.removeAllScriptMessageHandlers()
      view.removeFromSuperview()
    }
    view = nil
    phase = .idle
  }

  private func load(_ document: SealedDocument) {
    guard let response = document.response else { phase = .refused(LiveScreenAccess.unreachable); return }
    let view = WKWebView(frame: .zero, configuration: Self.configuration(bridge: LiveBridge(self)))
    view.navigationDelegate = self
    view.uiDelegate = self
    view.allowsLinkPreview = false
    view.allowsBackForwardNavigationGestures = false
    view.isInspectable = false
    #if os(iOS)
    view.accessibilityIdentifier = "computer.live"
    view.isOpaque = false
    view.backgroundColor = .clear
    view.scrollView.contentInsetAdjustmentBehavior = .never
    view.scrollView.bounces = false
    view.layer.cornerRadius = 10
    view.clipsToBounds = true
    #else
    view.setAccessibilityIdentifier("computer.live")
    view.setValue(false, forKey: "drawsBackground")
    view.wantsLayer = true
    view.layer?.cornerRadius = 10
    view.layer?.masksToBounds = true
    #endif
    self.view = view
    phase = .showing
    view.loadSimulatedRequest(URLRequest(url: SealedDocument.address), response: response, responseData: document.html)
  }

  func page(_ body: Any) {
    switch relay.page(body) {
    case .none: break
    case .connect: connect()
    case .close(let reason): socket?.close(reason)
    case .send(let frame):
      let bytes = frame.bytes
      let started = generation
      socket?.send(frame) { [weak self] in Task { @MainActor in if self?.generation == started { self?.relay.sent(bytes) } } }
    }
  }

  private func connect() {
    guard let target else { return }
    ended = nil
    endedBusy = false
    let take = pendingTake
    pendingTake = false
    let started = generation
    socket = LiveSocket(access.socket(target, take: take)) { [weak self] event in
      Task { @MainActor in self?.socket(event, started) }
    }
  }

  private func socket(_ event: LiveSocket.Event, _ started: Int) {
    guard started == generation else { return }
    switch event {
    case .open: call("open()")
    case .frame(let frame):
      if case .close(let reason) = relay.arrived(frame) { socket?.close(reason); return }
      switch frame {
      case .text(let text): call("text(data, bytes)", ["data": text, "bytes": frame.bytes])
      case .binary(let data): call("binary(data, bytes)", ["data": data.base64EncodedString(), "bytes": frame.bytes])
      }
    case .closed(let code, let reason, let status):
      socket = nil
      relay.ended()
      call("close()")
      if status == 401 { signedOut(); return }
      endedBusy = code == 4409
      ended = LiveScreenAccess.closing(code: code, reason: reason, status: status)
    }
  }

  private func call(_ method: String, _ arguments: [String: Any] = [:]) {
    view?.callAsyncJavaScript("globalThis.__botroomView?.\(method)", arguments: arguments, in: nil, in: .page, completionHandler: nil)
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let url = action.request.url, let frame = action.targetFrame, frame.isMainFrame else { return .cancel }
    return url == SealedDocument.address && action.navigationType != .linkActivated ? .allow : .cancel
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    nil
  }

  func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
    .deny
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    guard webView === view else { return }
    socket?.close()
    phase = .refused(LiveScreenAccess.unreachable)
  }
}

private final class LiveBridge: NSObject, WKScriptMessageHandler {
  weak var owner: LiveScreenController?

  init(_ owner: LiveScreenController) { self.owner = owner }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    MainActor.assumeIsolated {
      guard let owner, message.webView === owner.view, message.frameInfo.isMainFrame else { return }
      owner.page(message.body)
    }
  }
}
