import BotroomContract
import Foundation

public struct CallDetail: Equatable, Sendable {
  public struct Turn: Equatable, Sendable, Identifiable {
    public let id: Int
    public let isPerson: Bool
    public let text: String
    public let at: Date?
  }

  public let durationSeconds: Int?
  public let turns: [Turn]

  init(_ value: Components.Schemas.CallRead) {
    durationSeconds = value.call.durationSec
    turns = (value.transcript ?? []).enumerated().map { index, turn in
      Turn(
        id: index,
        isPerson: turn.role == "user",
        text: turn.text,
        at: turn.at > 0 ? Date(timeIntervalSince1970: Double(turn.at) / 1000) : nil
      )
    }
  }
}
