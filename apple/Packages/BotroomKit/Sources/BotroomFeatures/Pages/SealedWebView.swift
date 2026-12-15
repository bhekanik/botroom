import BotroomCore
import SwiftUI
import WebKit

struct SealedSource: Equatable {
  enum Content: Equatable { case document(SealedDocument), address(URL) }
  let content: Content
  let rules: SealedRules
  let scripts: Bool
  var card = false
  var scrolls = true
  var links = true

  static func document(_ document: SealedDocument, app: URL) -> SealedSource {
    SealedSource(content: .document(document), rules: SealedRules(kind: .document, app: app), scripts: document.scripts)
  }

  static func card(_ document: SealedDocument, app: URL, inline: Bool) -> SealedSource {
    SealedSource(content: .document(document), rules: SealedRules(kind: .document, app: app), scripts: document.scripts, card: true, scrolls: !inline, links: !inline)
  }

  static func page(_ opening: PageOpening, app: URL) -> SealedSource {
    switch opening {
    case .shell(let url): SealedSource(content: .address(url), rules: SealedRules(kind: .shell(url), app: app), scripts: true)
    case .content(let url, _, let scripts): SealedSource(content: .address(url), rules: SealedRules(kind: .content(url), app: app), scripts: scripts)
    }
  }
}

@MainActor final class SealedWebCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  var source: SealedSource
  var reopen: () -> Void = {}
  var outside: (URL) -> Void = { _ in }
  var failed: () -> Void = {}
  var loaded: () -> Void = {}
  var downloaded: (OpenedFile) -> Void = { _ in }
  var measured: (Double) -> Void = { _ in }
  var prompted: (String) -> Void = { _ in }
  private var downloads: [ObjectIdentifier: (folder: URL, name: String)] = [:]

  init(source: SealedSource) { self.source = source }

  static func configuration(scripts: Bool, bridge: WKScriptMessageHandler? = nil) -> WKWebViewConfiguration {
    let configuration = WKWebViewConfiguration()
    if let bridge {
      let world = WKContentWorld.world(name: CardBridge.world)
      configuration.userContentController.add(bridge, contentWorld: world, name: CardBridge.name)
      configuration.userContentController.addUserScript(WKUserScript(source: CardBridge.script, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: world))
    }
    configuration.websiteDataStore = .nonPersistent()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.preferences.isElementFullscreenEnabled = false
    configuration.defaultWebpagePreferences.allowsContentJavaScript = scripts
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    configuration.allowsAirPlayForMediaPlayback = false
    #if os(iOS)
    configuration.dataDetectorTypes = []
    configuration.allowsInlineMediaPlayback = true
    #endif
    return configuration
  }

  func makeView() -> WKWebView {
    let view = WKWebView(frame: .zero, configuration: Self.configuration(scripts: source.scripts, bridge: source.card ? CardBridge(owner: self) : nil))
    view.navigationDelegate = self
    view.uiDelegate = self
    view.allowsLinkPreview = false
    view.allowsBackForwardNavigationGestures = false
    view.isInspectable = false
    view.underPageBackgroundColor = .clear
    #if os(iOS)
    view.accessibilityIdentifier = "output.web"
    view.isOpaque = false
    view.backgroundColor = .clear
    view.scrollView.contentInsetAdjustmentBehavior = .never
    view.scrollView.isScrollEnabled = source.scrolls
    view.scrollView.bounces = source.scrolls
    #else
    view.setAccessibilityIdentifier("output.web")
    view.setValue(false, forKey: "drawsBackground")
    #endif
    load(in: view)
    return view
  }

  func load(in view: WKWebView) {
    switch source.content {
    case .document(let document):
      guard let response = document.response else { return failed() }
      view.loadSimulatedRequest(URLRequest(url: SealedDocument.address), response: response, responseData: document.html)
    case .address(let url):
      var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)
      request.httpShouldHandleCookies = true
      view.load(request)
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let url = action.request.url else { return .cancel }
    guard let target = action.targetFrame else { return act(source.rules.newWindow(url, fromMainFrame: action.sourceFrame.isMainFrame)) }
    if action.shouldPerformDownload, case .allow = source.rules.decide(.init(url: url, mainFrame: target.isMainFrame, link: false)), case .shell = source.rules.kind,
       target.isMainFrame { return .download }
    return act(source.rules.decide(.init(url: url, mainFrame: target.isMainFrame, link: action.navigationType == .linkActivated)))
  }

  private func act(_ verdict: SealedRules.Verdict) -> WKNavigationActionPolicy {
    switch verdict {
    case .allow: return .allow
    case .deny: return .cancel
    case .reopen: reopen(); return .cancel
    case .outside(let url): if source.links { outside(url) }; return .cancel
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    let http = response.response as? HTTPURLResponse
    if case .shell = source.rules.kind, response.isForMainFrame,
       http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true { return .download }
    guard response.canShowMIMEType, !response.isForMainFrame || source.rules.accepts(policy: http?.value(forHTTPHeaderField: "Content-Security-Policy")) else {
      if response.isForMainFrame { failed() }
      return .cancel
    }
    return .allow
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    nil
  }

  func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
    .deny
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded() }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { report(error) }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { report(error) }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed() }

  private func report(_ error: any Error) {
    let error = error as NSError
    if error.domain == NSURLErrorDomain, error.code == NSURLErrorCancelled { return }
    if error.domain == "WebKitErrorDomain", error.code == 102 { return }
    failed()
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
    guard let folder = try? OpenedFiles.makeFolder() else { return nil }
    let name = BotOutputs.safeName(suggestedFilename)
    downloads[ObjectIdentifier(download)] = (folder, name)
    return folder.appending(path: name)
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let held = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
    let data = try? Data(contentsOf: held.folder.appending(path: held.name))
    OpenedFiles.remove(held.folder)
    if let data { downloaded(OpenedFile(name: held.name, data: data)) }
  }

  func download(_ download: WKDownload, didFailWithError error: any Error, resumeData: Data?) {
    if let held = downloads.removeValue(forKey: ObjectIdentifier(download)) { OpenedFiles.remove(held.folder) }
  }

  func received(_ message: CardBridge.Message) {
    switch message {
    case .height(let height): measured(height)
    case .prompt(let prompt): if source.scripts { prompted(prompt) }
    }
  }
}

@MainActor final class CardBridge: NSObject, WKScriptMessageHandler {
  enum Message: Equatable { case height(Double), prompt(String) }

  static let world = "botroom-card"
  static let name = "botroomCard"
  static let script = """
  (function(){
    var root = document.documentElement, last = 0;
    function post(message){ try { window.webkit.messageHandlers.botroomCard.postMessage(message); } catch (e) {} }
    function measure(){
      var height = Math.ceil(root.scrollHeight > root.clientHeight ? root.scrollHeight : root.getBoundingClientRect().height);
      if (height <= 0 || height === last) return;
      last = height;
      post({ type: 'height', height: height });
    }
    var observer = new ResizeObserver(measure);
    observer.observe(root);
    if (document.body) observer.observe(document.body);
    addEventListener('load', measure);
    addEventListener('message', function(event){
      var data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type !== 'botroom-card-prompt' || typeof data.prompt !== 'string') return;
      if (navigator.userActivation && navigator.userActivation.isActive) post({ type: 'prompt', prompt: data.prompt });
    });
    measure();
  })();
  """

  private weak var owner: SealedWebCoordinator?

  init(owner: SealedWebCoordinator) { self.owner = owner }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, let parsed = Self.parse(message.body) else { return }
    owner?.received(parsed)
  }

  nonisolated static func parse(_ body: Any) -> Message? {
    guard let fields = body as? [String: Any], let type = fields["type"] as? String else { return nil }
    switch type {
    case "height":
      guard let height = (fields["height"] as? NSNumber)?.doubleValue, height.isFinite else { return nil }
      return .height(height)
    case "prompt":
      guard let raw = fields["prompt"] as? String else { return nil }
      let prompt = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      return prompt.isEmpty || prompt.count > 2000 ? nil : .prompt(prompt)
    default: return nil
    }
  }
}

struct SealedWebView {
  let source: SealedSource
  let reopen: () -> Void
  let outside: (URL) -> Void
  let failed: () -> Void
  let loaded: () -> Void
  let downloaded: (OpenedFile) -> Void
  var measured: (Double) -> Void = { _ in }
  var prompted: (String) -> Void = { _ in }

  func makeCoordinator() -> SealedWebCoordinator { SealedWebCoordinator(source: source) }

  private func make(_ coordinator: SealedWebCoordinator) -> WKWebView {
    connect(coordinator)
    return coordinator.makeView()
  }

  private func update(_ view: WKWebView, _ coordinator: SealedWebCoordinator) {
    connect(coordinator)
    guard coordinator.source != source else { return }
    coordinator.source = source
    coordinator.load(in: view)
  }

  private func connect(_ coordinator: SealedWebCoordinator) {
    coordinator.reopen = reopen
    coordinator.outside = outside
    coordinator.failed = failed
    coordinator.loaded = loaded
    coordinator.downloaded = downloaded
    coordinator.measured = measured
    coordinator.prompted = prompted
  }
}

#if os(iOS)
extension SealedWebView: UIViewRepresentable {
  func makeUIView(context: Context) -> WKWebView { make(context.coordinator) }
  func updateUIView(_ view: WKWebView, context: Context) { update(view, context.coordinator) }
}
#else
extension SealedWebView: NSViewRepresentable {
  func makeNSView(context: Context) -> WKWebView { make(context.coordinator) }
  func updateNSView(_ view: WKWebView, context: Context) { update(view, context.coordinator) }
}
#endif
