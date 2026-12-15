import Foundation

enum ChangeReply<Value: Sendable>: Sendable {
  case value(Value), signedOut, refused(String), lost(String)
}

extension PreferenceRequest {
  func changeReply<Value: Sendable>(_ http: any HTTPClient, address: BotroomAddress, cookie: String, unreadable: String,
                                    decode: @Sendable (Data) -> Value?) async -> ChangeReply<Value> {
    Self.changeReply(await serverReply(http, address: address, cookie: cookie), unreadable: unreadable, decode: decode)
  }

  static func changeReply<Value: Sendable>(_ reply: ServerReply?, unreadable: String, decode: (Data) -> Value?) -> ChangeReply<Value> {
    switch reply {
    case nil: return .lost(unreachable)
    case .ok(let body): return decode(body).map { .value($0) } ?? .lost(unreadable)
    case .botroomError(let status, let code, let message):
      if status == 401 || code == "auth_required" { return .signedOut }
      return status >= 500 || code == "outcome_unknown" ? .lost(message) : .refused(message)
    default: return .lost("Could not read Botroom's response. Check again.")
    }
  }
}

public enum ChangeOutcome: Equatable, Sendable {
  case done, dropped
  case refused(String)
}

extension PreferenceReadback {
  func change<Receipt: Sendable>(unconfirmed: String, send: () async -> ChangeReply<Receipt>, landed: () async -> Bool?) async -> (ChangeOutcome, Receipt?) {
    var confirmed: Bool? = false
    var explicitRefusal: String?
    let outcome = await save {
      switch await send() {
      case .value(let receipt): return .value(receipt)
      case .signedOut: return .signedOut
      case .refused(let message):
        explicitRefusal = message
        return .failed(message)
      case .lost(let message):
        confirmed = await landed()
        return .failed(message)
      }
    } adopt: { (_: Receipt) in nil } landed: { _ in confirmed == true }
    switch outcome {
    case .saved(let receipt): return (.done, receipt)
    case .readBack: return (.done, nil)
    case .refused(let message): return (.refused(confirmed == nil ? unconfirmed : message), nil)
    case .unconfirmed: return (.refused(explicitRefusal ?? unconfirmed), nil)
    case .dropped: return (.dropped, nil)
    }
  }

  func settle() async {
    let deadline = ContinuousClock.now + .seconds(3)
    while busy, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(20)) }
  }
}
