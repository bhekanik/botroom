import Foundation

struct TranscriptReadIntents: Equatable, Sendable {
  enum Reveal: Equatable, Sendable {
    case message(MessageReference, byPosition: Bool)
    case journal(String)
    case card(row: String, at: Date?)

    func row(in messages: [TranscriptMessage]) -> String? {
      switch self {
      case .message(let target, let byPosition):
        messages.first { byPosition ? $0.id == "\(target.entryId)/\(target.messageIndex)" : $0.reference == target }?.id
      case .journal(let id): messages.first { $0.journalId == id && !($0.speaker == .person && $0.retryOf != nil) }?.id
      case .card: nil
      }
    }
  }

  var view = false
  var tail = false
  var forward = false
  var earlier = false
  var reveal: Reveal?

  var hasWork: Bool { view || tail || earlier || forward || reveal != nil }

  enum Step: Equatable {
    case replaceView
    case read(TranscriptCursor, reveal: Reveal?)
    case landed(String)
    case skippedEarlier
  }

  mutating func next(window: TranscriptWindow?) -> Step {
    if view { view = false; return .replaceView }
    switch reveal {
    case .message(let target, _):
      return replacing(.entry(target.entryId))
    case .journal(let id):
      return replacing(.journal(id))
    case .card(let row, let at):
      if !tail, let window {
        if let at, window.hasEarlier, let first = window.firstId, let oldest = window.messages.lazy.compactMap(\.date).first, oldest > at {
          return .read(.before(first), reveal: nil)
        }
        reveal = nil
        return .landed(row)
      }
    case nil: break
    }
    if tail { tail = false; return .read(.tail, reveal: nil) }
    if reveal != nil { return .read(.tail, reveal: nil) }
    if earlier {
      earlier = false
      guard let held = window, held.hasEarlier, let first = held.firstId else { return .skippedEarlier }
      return .read(.before(first), reveal: nil)
    }
    forward = false
    return .read(window?.lastId.map { .after($0) } ?? .tail, reveal: nil)
  }

  private mutating func replacing(_ cursor: TranscriptCursor) -> Step {
    let source = reveal
    reveal = nil
    if tail { tail = false; forward = true }
    return .read(cursor, reveal: source)
  }

  mutating func readFailed(hasWindow: Bool) {
    if case .card(let row, _) = reveal { reveal = hasWindow ? .card(row: row, at: nil) : nil }
  }

  mutating func opened(hasWindow: Bool) {
    if hasWindow { forward = true } else { tail = true }
  }

  mutating func closed() {
    tail = false; forward = false; earlier = false; reveal = nil
  }

  mutating func rewritten() { tail = true }
}
