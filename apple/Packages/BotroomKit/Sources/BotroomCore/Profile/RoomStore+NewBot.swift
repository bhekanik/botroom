import Foundation

extension RoomStore {
  public func arrive(_ botId: String) async -> Bool {
    for attempt in 0..<4 {
      if bots.contains(where: { $0.id == botId }) { break }
      if attempt > 0 { try? await Task.sleep(for: .milliseconds(200)) }
      await read()
    }
    guard bots.contains(where: { $0.id == botId }) else { return false }
    _ = await openChat(forBot: botId)
    return true
  }
}
