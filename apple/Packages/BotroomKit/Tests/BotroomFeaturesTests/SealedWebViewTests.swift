#if os(macOS)
import AppKit
import Foundation
import Network
import Testing
import WebKit
@testable import BotroomCore
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct SealedWebViewTests {
  private final class Listener: @unchecked Sendable {
    let listener: NWListener
    private let lock = NSLock()
    private var seen: [String] = []
    private let reply: @Sendable (String) -> String?
    var port: UInt16 { listener.port?.rawValue ?? 0 }
    var paths: [String] { lock.withLock { seen } }

    init(_ reply: @escaping @Sendable (String) -> String? = { _ in nil }) async throws {
      self.reply = reply
      let parameters = NWParameters.tcp
      parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
      listener = try NWListener(using: parameters)
      listener.newConnectionHandler = { [weak self] connection in
        connection.start(queue: .global())
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, _ in
          guard let self, let data else { connection.cancel(); return }
          let path = String(decoding: data, as: UTF8.self).split(separator: " ").dropFirst().first.map(String.init) ?? ""
          self.lock.withLock { self.seen.append(path) }
          let answer = self.reply(path) ?? "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
          connection.send(content: Data(answer.utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
      }
      await withCheckedContinuation { (ready: CheckedContinuation<Void, Never>) in
        listener.stateUpdateHandler = { [weak listener] in if case .ready = $0 { listener?.stateUpdateHandler = nil; ready.resume() } }
        listener.start(queue: .global())
      }
    }

    static func page(_ html: String, _ headers: [String] = []) -> String {
      "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\(headers.map { $0 + "\r\n" }.joined())Content-Length: \(html.utf8.count)\r\nConnection: close\r\n\r\n\(html)"
    }
  }

  private static let policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts"

  private func open(_ source: SealedSource) async throws -> (SealedWebCoordinator, WKWebView, NSWindow) {
    let coordinator = SealedWebCoordinator(source: source)
    let view = coordinator.makeView()
    let window = OffscreenWindow(contentRect: NSRect(x: -20000, y: 0, width: 400, height: 400), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    for _ in 0..<100 where view.isLoading || view.url == nil { try await Task.sleep(for: .milliseconds(50)) }
    try await Task.sleep(for: .milliseconds(600))
    return (coordinator, view, window)
  }

  private func close(_ window: NSWindow) { window.contentView = nil; window.close() }

  private func value(_ view: WKWebView, _ script: String) async throws -> String { try #require(try await view.evaluateJavaScript("String(\(script))") as? String) }

  @Test func aCardCannotReachTheAppAnotherOriginOrAnySavedState() async throws {
    let app = try await Listener(), other = try await Listener()
    let html = """
    <p id=p>Card</p><img src="http://127.0.0.1:\(app.port)/img"><script>
    window.tried = [];
    const note = (name, run) => { try { run(); window.tried.push(name + ':ran') } catch (e) { window.tried.push(name + ':' + e.name) } };
    note('cookie', () => { document.cookie = 'a=1'; if (!document.cookie) throw new DOMException('', 'Empty') });
    note('storage', () => localStorage.setItem('a', '1'));
    note('bridge', () => { if (window.webkit && window.webkit.messageHandlers && Object.keys(window.webkit.messageHandlers).length) return; throw new DOMException('', 'NoBridge') });
    fetch('http://127.0.0.1:\(app.port)/api/v1/state', {credentials: 'include'}).then(() => window.tried.push('fetch:ran'), () => window.tried.push('fetch:refused'));
    const frame = document.createElement('iframe'); frame.src = 'http://127.0.0.1:\(other.port)/frame'; document.body.append(frame);
    window.open('http://127.0.0.1:\(other.port)/window');
    location.href = 'http://127.0.0.1:\(other.port)/leave?secret=1';
    </script>
    """
    let document = try #require(SealedDocument(html: Data(html.utf8), policy: Self.policy))
    let origin = try #require(URL(string: "http://127.0.0.1:\(app.port)"))
    let (coordinator, view, window) = try await open(.document(document, app: origin))
    defer { close(window) }
    #expect(try await value(view, "document.getElementById('p').textContent") == "Card")
    #expect(try await value(view, "self.origin") == "null")
    let tried = try await value(view, "window.tried.join()")
    #expect(tried.contains("storage:SecurityError") && tried.contains("bridge:NoBridge") && tried.contains("fetch:refused") && !tried.contains(":ran"), "\(tried)")
    #expect(app.paths.isEmpty && other.paths.isEmpty, "\(app.paths) \(other.paths)")
    #expect(view.configuration.websiteDataStore.isPersistent == false)
    _ = coordinator
  }

  @Test func theLiveScreensPolicyReachesNoNetworkFromThePageOrAWorker() async throws {
    let target = try await Listener()
    let policy = "default-src 'none'; script-src 'nonce-t3st'; worker-src blob:; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
    let at = "127.0.0.1:\(target.port)"
    let html = """
    <p id=p>Viewer</p><script nonce="t3st">
    window.tried = [];
    const note = (name, run) => { try { run(); } catch (e) { window.tried.push(name + ':' + e.name) } };
    note('ws', () => { const s = new WebSocket('ws://\(at)/page-ws'); s.onopen = () => window.tried.push('ws:opened'); });
    fetch('http://\(at)/page-fetch').then(() => window.tried.push('fetch:ran'), () => window.tried.push('fetch:refused'));
    const image = new Image(); image.onload = () => window.tried.push('img:loaded'); image.onerror = () => window.tried.push('img:refused'); image.src = 'http://\(at)/page-img';
    const code = "try { const s = new WebSocket('ws://\(at)/worker-ws'); s.onopen = () => postMessage('worker-ws:opened'); } catch (e) { postMessage('worker-ws:' + e.name) }" +
      "; fetch('http://\(at)/worker-fetch').then(() => postMessage('worker-fetch:ran'), () => postMessage('worker-fetch:refused'))";
    note('worker', () => { const w = new Worker(URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))); w.onmessage = (e) => window.tried.push(e.data); });
    </script>
    """
    let document = try #require(SealedDocument(html: Data(html.utf8), policy: policy))
    let response = try #require(document.response)
    let bridge = IgnoredBridge()
    let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 400, height: 400), configuration: LiveScreenController.configuration(bridge: bridge))
    let window = OffscreenWindow(contentRect: NSRect(x: -20000, y: 0, width: 400, height: 400), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    defer { close(window) }
    view.loadSimulatedRequest(URLRequest(url: SealedDocument.address), response: response, responseData: document.html)
    for _ in 0..<100 where view.isLoading || view.url == nil { try await Task.sleep(for: .milliseconds(50)) }
    try await Task.sleep(for: .milliseconds(2000))
    #expect(try await value(view, "document.getElementById('p').textContent") == "Viewer")
    #expect(try await value(view, "self.origin") == "null")
    let tried = try await value(view, "window.tried.join()")
    #expect(!tried.contains("opened") && !tried.contains(":ran") && !tried.contains("img:loaded"), "\(tried)")
    #expect(tried.contains("fetch:refused") && tried.contains("img:refused") && tried.contains("worker-fetch:refused"), "the page and its worker each tried: \(tried)")
    #expect(target.paths.isEmpty, "\(target.paths)")
  }

  private final class IgnoredBridge: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {}
  }

  @Test func aCardWithScriptsOffRunsNone() async throws {
    let document = try #require(SealedDocument(html: Data("<p id=p>Still</p><script>document.getElementById('p').textContent = 'Ran'</script>".utf8),
                                               policy: Self.policy.replacingOccurrences(of: "script-src 'unsafe-inline'", with: "script-src 'sha256-none'")))
    let (coordinator, view, window) = try await open(.document(document, app: try #require(URL(string: "https://room.example.com"))))
    defer { close(window) }
    #expect(view.configuration.defaultWebpagePreferences.allowsContentJavaScript == false)
    #expect(try await value(view, "document.getElementById('p').textContent") == "Still")
    _ = coordinator
  }

  @Test func aCardsFollowUpAndHeightReachTheAppButTheCardSeesNoBridge() async throws {
    let html = """
    <div style="height:240px">Card</div><button id=b onclick="window.parent.postMessage({type:'botroom-card-prompt',prompt:'  Ask about May  '},'*')">Ask</button>
    <script>window.seen = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.botroomCard)</script>
    """
    let document = try #require(SealedDocument(html: Data(html.utf8), policy: Self.policy))
    let coordinator = SealedWebCoordinator(source: .card(document, app: try #require(URL(string: "https://room.example.com")), inline: true))
    var prompts: [String] = [], heights: [Double] = []
    coordinator.prompted = { prompts.append($0) }
    coordinator.measured = { heights.append($0) }
    let view = coordinator.makeView()
    let window = OffscreenWindow(contentRect: NSRect(x: -20000, y: 0, width: 400, height: 400), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    defer { close(window) }
    for _ in 0..<100 where heights.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
    #expect(try await value(view, "window.seen") == "false")
    #expect(heights.last.map { $0 >= 240 } == true, "\(heights)")
    _ = try await view.evaluateJavaScript("document.getElementById('b').click(); 1")
    for _ in 0..<40 where prompts.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
    #expect(prompts == ["Ask about May"])
    #expect(CardBridge.parse(["type": "prompt", "prompt": String(repeating: "a", count: 2001)]) == nil)
    #expect(CardBridge.parse(["type": "prompt", "prompt": "   "]) == nil && CardBridge.parse(["type": "height", "height": Double.infinity]) == nil)
  }

  private func card(_ html: String, inline: Bool = true, prepare: (SealedWebCoordinator) -> Void = { _ in }) async throws -> (SealedWebCoordinator, WKWebView, NSWindow) {
    let document = try #require(SealedDocument(html: Data(html.utf8), policy: Self.policy))
    let coordinator = SealedWebCoordinator(source: .card(document, app: try #require(URL(string: "https://room.example.com")), inline: inline))
    prepare(coordinator)
    var loaded = false
    coordinator.loaded = { loaded = true }
    let view = coordinator.makeView()
    let window = OffscreenWindow(contentRect: NSRect(x: -20000, y: 0, width: 400, height: 400), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    for _ in 0..<100 where !loaded { try await Task.sleep(for: .milliseconds(50)) }
    return (coordinator, view, window)
  }

  @Test func aCardsScriptAloneCannotFillTheMessageBox() async throws {
    let html = """
    <button id=b onclick="window.parent.postMessage({type:'botroom-card-prompt',prompt:'Ask about May'},'*')">Ask</button>
    <script>
    document.getElementById('b').click();
    window.parent.postMessage({type:'botroom-card-prompt',prompt:'Sent on load'},'*');
    setTimeout(function(){ document.getElementById('b').click(); }, 150);
    </script>
    """
    var prompts: [String] = []
    let (coordinator, view, window) = try await card(html) { $0.prompted = { prompts.append($0) } }
    defer { close(window) }
    try await Task.sleep(for: .milliseconds(800))
    #expect(prompts.isEmpty, "Only a tap by the person fills the message box: \(prompts)")
    _ = coordinator
    _ = view
  }

  @Test func aCardInTheChatAsksAboutNoLinkButTheFullCardStillDoes() async throws {
    let html = "<a id=a href='https://example.com/next'>Next</a><script>setTimeout(function(){ document.getElementById('a').click() }, 100)</script>"
    for inline in [true, false] {
      let document = try #require(SealedDocument(html: Data(html.utf8), policy: Self.policy))
      let coordinator = SealedWebCoordinator(source: .card(document, app: try #require(URL(string: "https://room.example.com")), inline: inline))
      var outside: [URL] = []
      coordinator.outside = { outside.append($0) }
      let view = coordinator.makeView()
      let window = OffscreenWindow(contentRect: NSRect(x: -20000, y: 0, width: 400, height: 400), styleMask: [.borderless], backing: .buffered, defer: false)
      window.contentView = view
      for _ in 0..<30 where outside.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
      close(window)
      #expect(outside.isEmpty == inline, "inline \(inline): \(outside)")
    }
  }

  @Test func aCardWithScriptsOffStillReportsItsHeightAndSendsNoPrompt() async throws {
    let html = "<div style=\"height:300px\">Still</div><script>window.parent.postMessage({type:'botroom-card-prompt',prompt:'Ran'},'*')</script>"
    let document = try #require(SealedDocument(html: Data(html.utf8), policy: Self.policy.replacingOccurrences(of: "script-src 'unsafe-inline'", with: "script-src 'sha256-none'")))
    let coordinator = SealedWebCoordinator(source: .card(document, app: try #require(URL(string: "https://room.example.com")), inline: true))
    var prompts: [String] = [], heights: [Double] = []
    coordinator.prompted = { prompts.append($0) }
    coordinator.measured = { heights.append($0) }
    let view = coordinator.makeView()
    let window = OffscreenWindow(contentRect: NSRect(x: -20000, y: 0, width: 400, height: 400), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    defer { close(window) }
    for _ in 0..<100 where heights.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
    try await Task.sleep(for: .milliseconds(300))
    #expect(heights.last.map { $0 >= 300 } == true, "\(heights)")
    #expect(prompts.isEmpty)
  }

  @Test func aPageStaysOnItsHostAndAnExpiredOneAsksToReopen() async throws {
    let app = try await Listener(), other = try await Listener()
    let appPort = app.port, otherPort = other.port
    let host = try await Listener { path in
      switch path {
      case "/_open?g=1": "HTTP/1.1 302 Found\r\nLocation: /\r\nSet-Cookie: botroom_page=x; Path=/; HttpOnly; SameSite=Lax\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
      case "/": Listener.page("<p id=p>Shell</p><iframe sandbox=allow-scripts src='/_c/token/index.html'></iframe>")
      case "/_c/token/index.html":
        Listener.page("<script>fetch('http://127.0.0.1:\(appPort)/api/v1/state').catch(()=>0); location.href = 'http://127.0.0.1:\(otherPort)/leave'</script>",
                      ["Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; sandbox allow-scripts"])
      default: nil
      }
    }
    let start = try #require(URL(string: "http://localhost:\(host.port)/_open?g=1")), origin = try #require(URL(string: "http://127.0.0.1:\(app.port)"))
    let (coordinator, view, window) = try await open(.page(.shell(start), app: origin))
    defer { close(window) }
    var reopened = 0, outside: [URL] = []
    coordinator.reopen = { reopened += 1 }
    coordinator.outside = { outside.append($0) }
    #expect(try await value(view, "document.getElementById('p').textContent") == "Shell", "\(host.paths)")
    #expect(host.paths.contains("/_c/token/index.html") && app.paths.isEmpty && other.paths.isEmpty, "\(host.paths) \(app.paths) \(other.paths)")
    _ = try await view.evaluateJavaScript("location.href = 'http://127.0.0.1:\(app.port)/api/pages/open?page=x'; 1")
    try await Task.sleep(for: .milliseconds(500))
    #expect(reopened == 1 && app.paths.isEmpty)
    _ = try await view.evaluateJavaScript("location.href = 'http://127.0.0.1:\(app.port)/api/v1/state'; 1")
    try await Task.sleep(for: .milliseconds(500))
    #expect(app.paths.isEmpty && outside.isEmpty)
    #expect(try await value(view, "document.getElementById('p').textContent") == "Shell")
  }

  @Test func withoutAPageHostAFileOpensOnlyUnderTheSandboxPolicy() async throws {
    let app = try await Listener { path in
      path == "/sealed" ? Listener.page("<title>Page</title><p>Page</p>", ["Content-Security-Policy: default-src 'none'; connect-src 'none'; sandbox"]) : path == "/open" ? Listener.page("<p>Open</p>") : nil
    }
    let origin = try #require(URL(string: "http://127.0.0.1:\(app.port)"))
    let (sealed, view, window) = try await open(.page(.content(origin.appending(path: "sealed"), title: "Page", scripts: false), app: origin))
    #expect(view.title == "Page" && view.url?.path == "/sealed")
    close(window)
    let coordinator = SealedWebCoordinator(source: .page(.content(origin.appending(path: "open"), title: "Page", scripts: true), app: origin))
    var failed = false
    coordinator.failed = { failed = true }
    let refused = coordinator.makeView()
    for _ in 0..<60 where !failed { try await Task.sleep(for: .milliseconds(50)) }
    #expect(failed)
    _ = refused
    _ = sealed
  }
}
#endif
