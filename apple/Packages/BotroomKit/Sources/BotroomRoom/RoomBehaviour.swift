import BotroomFaces

public enum RoomZone: String, CaseIterable, Sendable {
  case work, lounge, nook, edge, floor, here

  var seatZone: SeatZone? { SeatZone(rawValue: rawValue) }
}

public enum BubbleKind: String, CaseIterable, Sendable {
  case speech, muted, thought, wait, sleep, chat
}

public struct RoomBehaviour: Equatable, Sendable {
  public var zone: RoomZone = .here
  public var facesViewer = false
  public var bubble: BubbleKind?
  public var attention = false
  public var dim = false
  public var sits = false
  public var slumps = false
  public var laptop = false
  public var wanders = false

  public static func of(_ state: ActivityState) -> RoomBehaviour {
    switch state {
    case .needsYou: RoomBehaviour(zone: .here, facesViewer: true, bubble: .speech, attention: true)
    case .failed: RoomBehaviour(zone: .here, facesViewer: true, bubble: .muted, slumps: true)
    case .working: RoomBehaviour(zone: .work, laptop: true)
    case .writing: RoomBehaviour(zone: .work, bubble: .thought, laptop: true)
    case .thinking: RoomBehaviour(zone: .here, bubble: .thought)
    case .waiting: RoomBehaviour(zone: .lounge, bubble: .wait, sits: true)
    case .dreaming: RoomBehaviour(zone: .nook, bubble: .sleep)
    case .offline: RoomBehaviour(zone: .edge, dim: true)
    case .idle, .done: RoomBehaviour(zone: .floor, wanders: true)
    }
  }

  public static let attentionMs = 4000.0

  public static func bubbleText(_ state: ActivityState, label: String) -> String {
    state == .failed ? "Last run failed" : label
  }

  public static func bubbleKind(state: ActivityState, with: String?, settled: Bool) -> BubbleKind? {
    if with != nil && state == .working { return settled ? .chat : nil }
    let behaviour = of(state)
    if behaviour.bubble != nil && behaviour.zone != .here && !settled { return nil }
    return behaviour.bubble
  }

  public static let bubblePriority: [BubbleKind: Int] = [.speech: 0, .muted: 1, .chat: 2, .thought: 3, .wait: 4, .sleep: 5]
}
