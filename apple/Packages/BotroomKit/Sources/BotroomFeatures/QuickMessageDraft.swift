#if os(macOS)
import BotroomCore
import BotroomDesign
import Foundation

public struct QuickMessageDraft {
  public struct Send {
    public let bot: String
    public let payload: String
    public let id: String
    fileprivate let name: String
    fileprivate let revision: Int
  }

  public var text: String { didSet { if oldValue != text { edited() } } }
  public var bot: String { didSet { if oldValue != bot { edited() } } }
  public private(set) var status: String?
  private var stale = false
  public private(set) var sent: String?
  private var revision = 0
  private var pending: Send?
  private var retry: Send?

  public init(bot: String, text: String) {
    self.bot = bot
    self.text = text
  }

  public var sending: Bool { pending != nil }
  public var canSend: Bool { !stale && !sending && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  public mutating func begin(name: String) -> Send? {
    guard canSend else { return nil }
    let payload = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let id = retry.flatMap { $0.bot == bot && $0.payload == payload ? $0.id : nil } ?? CommandClient.newOperationId()
    pending = Send(bot: bot, payload: payload, id: id, name: name, revision: revision)
    status = "Sending to \(name)…"
    return pending
  }

  public mutating func finish(_ request: Send, accepted: Bool?) -> Haptics.Kind? {
    guard pending?.id == request.id, pending?.revision == request.revision else { return nil }
    pending = nil
    guard let accepted else {
      stale = true
      status = "The account changed. Reopen Quick Message."
      return nil
    }
    guard accepted else {
      retry = request
      status = "Couldn’t confirm with \(request.name)."
      return .error
    }
    retry = nil
    if revision == request.revision {
      text = ""
      sent = request.id
    }
    status = "Sent to \(request.name)"
    return .send
  }

  private mutating func edited() {
    revision += 1
    sent = nil
    if !sending && !stale { status = nil }
  }
}
#endif
