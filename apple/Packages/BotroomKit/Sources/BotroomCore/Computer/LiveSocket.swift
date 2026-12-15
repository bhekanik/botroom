import Foundation

public final class LiveSocket: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
  public enum Event: Equatable, Sendable {
    case open
    case frame(LiveFrame)
    case closed(code: Int, reason: String?, status: Int?)
  }

  private let lock = NSLock()
  private let events: @Sendable (Event) -> Void
  private var session: URLSession?
  private var task: URLSessionWebSocketTask?
  private var finished = false

  public init(_ request: URLRequest, events: @escaping @Sendable (Event) -> Void) {
    self.events = events
    super.init()
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCache = nil
    configuration.waitsForConnectivity = false
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    let task = session.webSocketTask(with: request)
    task.maximumMessageSize = LiveRelay.maxMessageBytes
    lock.withLock { self.session = session; self.task = task }
    task.resume()
  }

  public func send(_ frame: LiveFrame, done: @escaping @Sendable () -> Void) {
    guard let task = lock.withLock({ finished ? nil : task }) else { return done() }
    let message: URLSessionWebSocketTask.Message = switch frame {
    case .text(let text): .string(text)
    case .binary(let data): .data(data)
    }
    task.send(message) { _ in done() }
  }

  public func close(_ reason: String? = nil) {
    guard let task = lock.withLock({ finished ? nil : task }) else { return }
    task.cancel(with: reason == nil ? .normalClosure : .policyViolation, reason: reason.map { Data($0.utf8) })
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      guard let self, case .success(let message) = result else { return }
      switch message {
      case .string(let text): self.events(.frame(.text(text)))
      case .data(let data): self.events(.frame(.binary(data)))
      @unknown default: break
      }
      self.receive(task)
    }
  }

  private func finish(code: Int, reason: String?, status: Int?) {
    let session: URLSession? = lock.withLock {
      guard !finished else { return nil }
      finished = true
      return self.session
    }
    guard let session else { return }
    events(.closed(code: code, reason: reason, status: status))
    session.finishTasksAndInvalidate()
  }

  public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
    events(.open)
    receive(webSocketTask)
  }

  public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
    finish(code: closeCode.rawValue, reason: reason.map { String(decoding: $0, as: UTF8.self) }, status: nil)
  }

  public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    let status = (task.response as? HTTPURLResponse)?.statusCode
    let webSocket = task as? URLSessionWebSocketTask
    let code = webSocket.map { $0.closeCode == .invalid ? 1006 : $0.closeCode.rawValue } ?? 1006
    finish(code: code, reason: webSocket?.closeReason.map { String(decoding: $0, as: UTF8.self) }, status: status)
  }
}
