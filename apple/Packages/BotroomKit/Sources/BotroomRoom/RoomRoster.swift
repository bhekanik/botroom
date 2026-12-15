import BotroomFaces

public enum RoomRoster {
  public static let phoneMax = 10

  static func rank(_ state: ActivityState) -> Int {
    switch state {
    case .needsYou: 0
    case .failed: 1
    case .working, .writing, .thinking: 2
    case .waiting: 3
    case .done: 4
    case .dreaming: 5
    case .idle: 6
    case .offline: 7
    }
  }

  public static func visible<T>(_ bots: [T], max: Int?, id: (T) -> String, state: (T) -> ActivityState) -> (shown: [T], hidden: Int) {
    guard let max, bots.count > max else { return (bots, 0) }
    let chosen = Set(bots.enumerated()
      .sorted { a, b in
        let ra = rank(state(a.element)), rb = rank(state(b.element))
        return ra != rb ? ra < rb : a.offset < b.offset
      }
      .prefix(max)
      .map { id($0.element) })
    return (bots.filter { chosen.contains(id($0)) }, bots.count - max)
  }
}
