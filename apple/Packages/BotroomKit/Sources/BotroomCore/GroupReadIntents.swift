import Foundation

struct GroupReadIntents: Equatable, Sendable {
  var tail = false
  var earlier = false
  var forward = false
  var landing: String?
  var landingOffset: Double = 0
  var landingReveals = false
  var replacing = false

  var hasWork: Bool { tail || earlier || forward || landing != nil }

  enum Step: Equatable {
    case read(GroupTranscriptCursor, offset: Double, reveals: Bool)
    case skippedEarlier
  }

  mutating func next(held: GroupTranscriptWindow?) -> Step {
    let offset = landingOffset
    let reveals = landingReveals
    if let id = landing {
      landing = nil
      landingReveals = false
      return .read(.entry(id), offset: offset, reveals: reveals)
    }
    if earlier {
      earlier = false
      guard let id = held?.entryIds.first, held?.metadata.hasEarlier == true else { return .skippedEarlier }
      return .read(.before(id), offset: offset, reveals: reveals)
    }
    if forward {
      forward = false
      return .read(held?.entryIds.last.map { .after($0) } ?? .tail, offset: offset, reveals: reveals)
    }
    tail = false
    return .read(.tail, offset: offset, reveals: reveals)
  }

  mutating func cleared() {
    tail = false; earlier = false; forward = false; landing = nil
  }

  mutating func recover(anchor: String?, offset: Double) {
    cleared()
    replacing = true
    landingReveals = false
    if let anchor { landing = anchor; landingOffset = offset } else { tail = true }
  }

  mutating func staleCursor(_ cursor: GroupTranscriptCursor, anchor: String?, offset: Double) {
    if case .entry = cursor { replacing = true; tail = true } else { recover(anchor: anchor, offset: offset) }
  }

  mutating func pageDidNotFit(_ cursor: GroupTranscriptCursor, heldEnd: Int?, pageStart: Int?, anchor: String?, offset: Double) {
    if case .tail = cursor, let heldEnd, let pageStart, pageStart > heldEnd {
      forward = true
      tail = true
    } else {
      recover(anchor: anchor, offset: offset)
    }
  }

  mutating func merged(_ cursor: GroupTranscriptCursor, hasLater: Bool) {
    replacing = false
    if case .after = cursor, hasLater { forward = true }
  }
}
