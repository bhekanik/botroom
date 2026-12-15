import Foundation

enum GroupPostEvent: Equatable, Sendable, CaseIterable {
  case posted
  case receiptSeen
  case refused
  case unconfirmed
  case restarted
}

enum GroupPostProgress {
  static func next(from state: GroupPendingPost.State, _ event: GroupPostEvent) -> GroupPendingPost.State? {
    switch event {
    case .posted:
      switch state {
      case .recorded, .unknown, .refused: .sent
      case .sent, .accepted: nil
      }
    case .receiptSeen: state == .sent ? .accepted : nil
    case .refused: state == .sent ? .refused : nil
    case .unconfirmed: state == .sent ? .unknown : nil
    case .restarted:
      switch state {
      case .recorded, .sent: .unknown
      case .unknown, .refused, .accepted: nil
      }
    }
  }
}

extension GroupPendingPost {
  @discardableResult
  mutating func advance(_ event: GroupPostEvent) -> Bool {
    guard let next = GroupPostProgress.next(from: state, event) else { return false }
    state = next
    return true
  }
}
