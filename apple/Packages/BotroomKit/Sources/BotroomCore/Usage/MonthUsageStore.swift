import Foundation
import Observation

@MainActor @Observable
public final class MonthUsageStore {
  public enum Line: Equatable, Sendable { case loading, failed, words(String) }

  private let readback: PreferenceReadback<UsageReport>
  private var watchers = 0
  private var readAt: Date?

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    readback = PreferenceReadback(unconfirmed: "", isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await PreferenceRequest(path: "/api/v1/usage").reply(http, address: address, cookie: cookie, unreadable: "Couldn’t load usage", decode: UsageReport.decode)
    }
  }

  func suspend() { readback.suspend() }
  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }

  public func watch() async {
    watchers += 1
    defer { watchers -= 1 }
    if !readback.fresh || readAt.map({ Date.now.timeIntervalSince($0) > 30 }) ?? true {
      readAt = .now
      Task { await readback.refresh() }
    }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  func refresh() async { readAt = .now; await readback.refresh() }

  public func line(forBot botId: String) -> Line {
    guard let report = readback.value else { return readback.error == nil || readback.busy ? .loading : .failed }
    guard let row = report.bots.first(where: { $0.botId == botId }) else { return .words("Nothing yet") }
    let parts = [
      row.amountMicros > 0 ? UsageWords.money(row.amountMicros) : nil,
      row.tokens > 0 ? "\(UsageWords.tokens(row.tokens)) tokens" : nil,
      row.seconds > 0 ? "\(UsageWords.duration(row.seconds)) computer time" : nil,
    ].compactMap { $0 }
    return .words(parts.isEmpty ? "Nothing yet" : parts.joined(separator: " · "))
  }
}
