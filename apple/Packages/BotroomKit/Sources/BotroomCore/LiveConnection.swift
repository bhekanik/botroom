import Foundation

public actor LiveConnection: LiveStream {
  public enum Signal: Sendable, Equatable {
    case opened
    case event(LiveEvent)
    case dropped
    case signedOut
  }

  private let address: BotroomAddress
  private let cookie: String
  private let session: URLSession
  private var task: Task<Void, Never>?
  private var lastEventId: String?
  private let presence: StreamPresence?
  static let backoff: [UInt64] = [1, 2, 5, 10]

  public init(address: BotroomAddress, cookie: String, resumeFrom position: String? = nil, presence: StreamPresence? = nil) {
    self.presence = presence
    self.address = address
    self.cookie = cookie
    lastEventId = position
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = 45
    configuration.timeoutIntervalForResource = .infinity
    configuration.urlCache = nil
    configuration.httpAdditionalHeaders = ["User-Agent": AppUserAgent.value]
    session = URLSession(configuration: configuration, delegate: URLSessionHTTPClient.NoRedirects(), delegateQueue: nil)
  }

  public func start(_ onSignal: @escaping @Sendable (Signal) async -> Void) {
    guard task == nil else { return }
    task = Task { [weak self] in
      var attempt = 0
      while !Task.isCancelled {
        guard let self else { return }
        if !NetworkReachability.shared.isConnected {
          await onSignal(.dropped)
          await NetworkReachability.shared.waitUntilConnected()
          if Task.isCancelled { return }
          attempt = 0
        }
        let interval = BotroomLog.signposter.beginInterval("sse-connect")
        let outcome = await self.runOnce(onSignal)
        BotroomLog.signposter.endInterval("sse-connect", interval)
        if outcome == .signedOut { await onSignal(.signedOut); return }
        if outcome == .opened { attempt = 0 }
        await onSignal(.dropped)
        if !NetworkReachability.shared.isConnected {
          continue
        }
        let delay = Self.backoff[min(attempt, Self.backoff.count - 1)]
        attempt += 1
        try? await Task.sleep(for: .seconds(delay))
      }
    }
  }

  public func stop() {
    task?.cancel()
    task = nil
  }

  public var position: String? { lastEventId }

  private enum Outcome { case opened, failed, signedOut }

  private func runOnce(_ onSignal: @escaping @Sendable (Signal) async -> Void) async -> Outcome {
    var request = URLRequest(url: address.url("/api/v1/events" + (presence.map { "?presence=\($0.rawValue)" } ?? "")))
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    request.setValue("\(address.sessionCookieName)=\(cookie)", forHTTPHeaderField: "Cookie")
    if let lastEventId { request.setValue(lastEventId, forHTTPHeaderField: "Last-Event-ID") }
    do {
      let (bytes, response) = try await session.bytes(for: request)
      guard let http = response as? HTTPURLResponse else { return .failed }
      if http.statusCode == 401 { return .signedOut }
      guard http.statusCode == 200, (http.value(forHTTPHeaderField: "Content-Type") ?? "").hasPrefix("text/event-stream") else { return .failed }
      await onSignal(.opened)
      var splitter = LineSplitter()
      var parser = ServerSentEventParser()
      let decoder = JSONDecoder()
      for try await byte in bytes {
        guard let line = splitter.feed(byte), let event = parser.feed(line) else { continue }
        if let id = event.id { lastEventId = id }
        if event.event == "reset" {
          lastEventId = nil
          await onSignal(.event(LiveEvent.reset))
          continue
        }
        if let live = try? decoder.decode(LiveEvent.self, from: Data(event.data.utf8)) {
          await onSignal(.event(live))
        }
      }
      return .opened
    } catch {
      return .failed
    }
  }
}

public protocol LiveStream: Actor {
  func start(_ onSignal: @escaping @Sendable (LiveConnection.Signal) async -> Void)
  func stop()
}

extension LiveEvent {
  public static let reset = LiveEvent(type: "reset", epoch: "", cursor: "", resources: [:], data: nil)
}
