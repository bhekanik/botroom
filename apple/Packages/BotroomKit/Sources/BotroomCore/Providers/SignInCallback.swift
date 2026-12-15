import Foundation
import Network

public struct SignInCallback: Equatable, Sendable {
  static let host = "127.0.0.1"
  static let port: UInt16 = 1455
  static let path = "/auth/callback"

  let target: String
  public var secret: SecretText { SecretText("http://\(Self.host):\(Self.port)\(target)") }

  public static func == (a: Self, b: Self) -> Bool { a.target == b.target }

  init?(request: String, link: URL) {
    let line = request.prefix { $0 != "\r\n" && $0 != "\r" && $0 != "\n" }.split(separator: " ")
    guard line.count == 3, line[0] == "GET", line[2].hasPrefix("HTTP/1."), line[1].utf8.count <= 8000,
          let parts = URLComponents(string: String(line[1])), parts.host == nil, parts.path == Self.path,
          let wanted = Self.item("state", URLComponents(url: link, resolvingAgainstBaseURL: false)),
          Self.item("state", parts) == wanted, Self.item("code", parts) != nil, Self.item("client_id", parts) != nil else { return nil }
    target = String(line[1])
  }

  private static func item(_ name: String, _ parts: URLComponents?) -> String? {
    let found = parts?.queryItems?.filter { $0.name == name } ?? []
    guard found.count == 1, let value = found[0].value, !value.isEmpty else { return nil }
    return value
  }
}

public final class SignInCallbackListener: @unchecked Sendable {
  private let link: URL
  private let port: UInt16
  private let queue = DispatchQueue(label: "botroom.sign-in-callback")
  private let found: @Sendable (SignInCallback) -> Void
  private var listener: NWListener?
  private var open: [ObjectIdentifier: NWConnection] = [:]
  private var ended = false

  public convenience init(link: URL, found: @escaping @Sendable (SignInCallback) -> Void) {
    self.init(link: link, port: SignInCallback.port, found: found)
  }

  init(link: URL, port: UInt16, found: @escaping @Sendable (SignInCallback) -> Void) {
    self.link = link
    self.port = port
    self.found = found
  }

  deinit { listener?.cancel() }

  public func start() {
    queue.async { [self] in
      guard !ended, listener == nil, let port = NWEndpoint.Port(rawValue: port) else { return }
      let parameters = NWParameters.tcp
      parameters.requiredInterfaceType = .loopback
      parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(SignInCallback.host), port: port)
      parameters.allowLocalEndpointReuse = true
      guard let listener = try? NWListener(using: parameters) else { return }
      self.listener = listener
      listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
      listener.start(queue: queue)
    }
  }

  public func stop() {
    queue.async { [self] in
      ended = true
      listener?.cancel()
      listener = nil
      for connection in open.values { connection.cancel() }
      open = [:]
    }
  }

  private func accept(_ connection: NWConnection) {
    guard !ended, open.count < 8 else { connection.cancel(); return }
    let id = ObjectIdentifier(connection)
    open[id] = connection
    connection.start(queue: queue)
    read(connection, Data())
    queue.asyncAfter(deadline: .now() + 10) { [weak self] in self?.drop(connection) }
  }

  private func read(_ connection: NWConnection, _ data: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] more, _, isComplete, error in
      guard let self else { return }
      let data = data + (more ?? Data())
      if let text = String(data: data, encoding: .utf8), text.contains("\r\n\r\n") { self.answer(connection, text) }
      else if isComplete || error != nil || data.count > 16_384 { self.drop(connection) }
      else { self.read(connection, data) }
    }
  }

  private func answer(_ connection: NWConnection, _ text: String) {
    let callback = ended ? nil : SignInCallback(request: text, link: link)
    let words = callback == nil ? "Not found" : "You can go back to Botroom."
    let page = Data("<!doctype html><meta name=viewport content=\"width=device-width\"><title>Botroom</title><p>\(words)</p>".utf8)
    var reply = Data(("HTTP/1.1 \(callback == nil ? "404 Not Found" : "200 OK")\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(page.count)\r\n"
      + "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n").utf8)
    reply.append(page)
    connection.send(content: reply, completion: .contentProcessed { [weak self] _ in
      self?.drop(connection)
      guard let self, let callback, !self.ended else { return }
      self.ended = true
      self.listener?.cancel()
      self.listener = nil
      self.found(callback)
    })
  }

  private func drop(_ connection: NWConnection) {
    if open.removeValue(forKey: ObjectIdentifier(connection)) != nil { connection.cancel() }
  }
}
