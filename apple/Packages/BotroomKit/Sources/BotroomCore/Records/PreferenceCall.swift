import Foundation

public struct PreferenceCall: Codable, Hashable, Sendable {
  public let id: String
  public let from: Date?
  public let to: Date?

  static let tools: Set<String> = ["change_setting", "set_model", "set_bots_model", "rename_self", "set_responsibility", "manage_schedule"]

  var span: ClosedRange<Date>? {
    guard let from, let to, from <= to else { return nil }
    return from...to
  }

  static func all(in messages: [TranscriptPage.Message]) -> [PreferenceCall] {
    var called: [String: Date?] = [:]
    var order: [String] = []
    var other: Set<String> = []
    var answered: [String: Date] = [:]
    for message in messages {
      if message.role == "toolResult", let id = message.toolCallId, let at = message.moment { answered[id] = at }
      guard message.role == "assistant", case .parts(let parts) = message.content else { continue }
      for call in parts where call.type == "toolCall" {
        guard let id = call.id else { continue }
        guard tools.contains(call.name ?? "") else { other.insert(id); continue }
        if called[id] == nil { order.append(id) }
        called[id] = .some(message.moment)
      }
    }
    let late = answered.filter { called[$0.key] == nil && !other.contains($0.key) }
    return order.map { PreferenceCall(id: $0, from: called[$0] ?? nil, to: answered[$0]) }
      + late.map { PreferenceCall(id: $0.key, from: nil, to: $0.value) }
  }

  static func joined(_ held: [PreferenceCall], _ next: [PreferenceCall]) -> [PreferenceCall] {
    var order: [String] = []
    var found: [String: PreferenceCall] = [:]
    for call in held + next {
      guard let known = found[call.id] else {
        order.append(call.id)
        found[call.id] = call
        continue
      }
      found[call.id] = PreferenceCall(id: call.id, from: known.from ?? call.from, to: known.to ?? call.to)
    }
    return order.compactMap { found[$0] }
  }
}
