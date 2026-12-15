import BotroomCore
import Foundation

enum GroupWords {
  static let newGroup = "New group"
  static let keep = "Keep this group"
  static let tidied = "This group was tidied. Restore it to keep talking."
  static let saw = "What this bot saw"

  static func exposure(people: [String], bots: [String]) -> String {
    "\(people.joined(separator: " and ")) will be able to talk to \(bots.joined(separator: " and ")) in this group. \(bots.count == 1 ? "It" : "They") won’t use anything from your private chats."
  }

  static func count(_ group: GroupSummary) -> String {
    "\(group.people.count) \(group.people.count == 1 ? "person" : "people") · \(group.bots.count) \(group.bots.count == 1 ? "bot" : "bots")"
  }

  static func closesIn(_ at: Double, now: Date = .now) -> String {
    let days = max(0, Int(((at - now.timeIntervalSince1970 * 1000) / 86_400_000).rounded(.up)))
    return days == 0 ? "today" : days == 1 ? "tomorrow" : "in \(days) days"
  }

  static func closing(_ closing: GroupSummary.Closing, bot: String?, now: Date = .now) -> String {
    let when = closesIn(closing.at, now: now)
    return closing.reason == "resolved"
      ? "\(bot.map { "\($0)’s" } ?? "The") work here looks done. This group will be tidied \(when)."
      : "This group has been quiet. It will be tidied \(when)."
  }
}

enum GroupConfirm: Equatable, Identifiable {
  case person(key: String, name: String)
  case bot(id: String, name: String)
  case leave

  var id: String {
    switch self {
    case .person(let key, _): "person:\(key)"
    case .bot(let id, _): "bot:\(id)"
    case .leave: "leave"
    }
  }

  var change: GroupChange {
    switch self {
    case .person(let key, _): .removePerson(key)
    case .bot(let id, _): .removeBot(id)
    case .leave: .leave
    }
  }

  var done: String {
    switch self {
    case .person(_, let name), .bot(_, let name): "Removed \(name)"
    case .leave: "You left the group"
    }
  }

  var keep: String { self == .leave ? "Stay" : "Keep" }
  var go: String { self == .leave ? "Leave group" : "Remove" }

  func title(_ group: String) -> String {
    switch self {
    case .person(_, let name), .bot(_, let name): "Remove \(name) from \(group)?"
    case .leave: "Leave \(group)?"
    }
  }

  func message(owner: Bool, alone: Bool) -> String {
    switch self {
    case .person(_, let name):
      "\(name) can't open this group or its history any more, and anything they asked a bot here stops. Their earlier messages stay for everyone else."
    case .bot(_, let name):
      "\(name) stops answering here, and anything it's working on in this group stops. Its own chats aren't affected."
    case .leave:
      owner && alone
        ? "You're the only person here, so the group closes. Anything you asked a bot here stops."
        : owner
          ? "Whoever has been here longest becomes the owner. You'll lose access unless they add you back, and anything you asked a bot here stops."
          : "You'll lose access unless the owner adds you back. Anything you asked a bot here stops."
    }
  }
}
