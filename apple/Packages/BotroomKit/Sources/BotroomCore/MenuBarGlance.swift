import Foundation

public struct MenuBarGlance: Equatable, Sendable {
  public enum Pose: Equatable, Sendable { case needsYou, failed, working, resting }

  public let face: RosterBot?
  public let pose: Pose
  public let place: String?
  public let count: Int
  public let working: [RosterBot]

  public static let limit = 5
  static let runStates: Set<String> = ["working", "writing", "thinking"]

  private struct Wait {
    let face: RosterBot?
    let place: String
    let signal: RosterSignal
    let count: Int
    let order: Int

    var rank: Int { signal == .approval ? 0 : signal == .input ? 1 : 2 }
  }

  public init(bots: [RosterBot], groups: [GroupSummary] = [], attentionCount: Int?) {
    let botWaits = bots.enumerated().compactMap { index, bot -> Wait? in
      guard let signal = bot.roster?.signal, signal != .reply, let waiting = bot.roster?.waiting, waiting.count > 0 else { return nil }
      return Wait(face: bot, place: bot.name, signal: signal, count: waiting.count, order: index)
    }
    let groupWaits = groups.enumerated().compactMap { index, group -> Wait? in
      guard let signal = group.roster?.signal, signal != .reply, let waiting = group.roster?.waiting, waiting.count > 0 else { return nil }
      let name = group.title { id in bots.first { $0.id == id }?.name ?? "A bot" }
      return Wait(face: bots.first { group.bots.contains($0.id) }, place: name, signal: signal, count: waiting.count, order: bots.count + index)
    }
    let waits = (botWaits + groupWaits).sorted { a, b in
      if a.rank != b.rank { return a.rank < b.rank }
      if a.count != b.count { return a.count > b.count }
      return a.order < b.order
    }
    let running = bots.enumerated()
      .filter { $0.element.waitingCount == 0 && Self.runStates.contains($0.element.activity?.state ?? "") }
      .sorted { a, b in
        let sinceA = a.element.activity?.since ?? .distantFuture, sinceB = b.element.activity?.since ?? .distantFuture
        return sinceA != sinceB ? sinceA < sinceB : a.offset < b.offset
      }
      .map(\.element)

    working = Array(running.prefix(Self.limit))
    count = attentionCount ?? waits.reduce(0) { $0 + $1.count }
    if let lead = waits.first {
      face = lead.face
      place = lead.place
      pose = lead.signal == .failure ? .failed : .needsYou
    } else if let first = running.first {
      face = first
      place = first.name
      pose = .working
    } else {
      face = bots.first
      place = nil
      pose = .resting
    }
  }
}

extension RosterBot {
  var waitingCount: Int { roster?.waiting?.count ?? 0 }
}
