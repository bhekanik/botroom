import Foundation
import Observation

public enum UsageTarget: Hashable, Sendable { case budget(String), addFixed, fixed(String) }

public enum UsageChange: Equatable, Sendable {
  case budget(source: String, monthlyUsd: Double?)
  case addFixed(name: String, monthlyUsd: Double)
  case removeFixed(id: String)
}

extension UsageChange: SettingsChange {
  public var target: UsageTarget {
    switch self {
    case .budget(let source, _): .budget(source)
    case .addFixed: .addFixed
    case .removeFixed(let id): .fixed(id)
    }
  }

  func landed(in value: UsageBook, since before: UsageBook) -> Bool {
    switch self {
    case .budget(let source, let usd):
      return value.report.budget(source).map { $0.capMicros == usd.map(Self.micros) } ?? (usd == nil)
    case .addFixed(let name, let usd):
      let old = Set(before.report.fixed.map(\.id))
      return value.report.fixed.contains { !old.contains($0.id) && $0.name == name && $0.monthlyMicros == Self.micros(usd) }
    case .removeFixed(let id): return !value.report.fixed.contains { $0.id == id }
    }
  }

  private static func micros(_ usd: Double) -> Double { (usd * 1_000_000).rounded() }
}

@MainActor @Observable
public final class UsageStore {
  @MainActor @Observable
  final class Selection { var month: String? }

  public var book: UsageBook? { changes.value }
  public var pending: UsageChange? { changes.pending }
  public var settledLate: UsageChange? { changes.settledLate }
  public var busy: Bool { changes.busy }
  public var canChange: Bool { changes.canChange && !isPlaceholder }
  public var error: String? { changes.problem?.message }
  public var errorTarget: UsageTarget? { changes.problem?.target }
  public var isThisMonth: Bool { selection.month == nil }
  public var shownMonth: String? { selection.month ?? book?.report.currentMonth }
  public var isPlaceholder: Bool { book.map { $0.report.month != (selection.month ?? $0.report.currentMonth) } ?? false }
  public var canGoBack: Bool { book.map { UsageWords.shift($0.report.currentMonth, by: -24) != shownMonth } ?? false }
  public var canGoForward: Bool { book.map { $0.report.currentMonth != shownMonth } ?? false }

  private let selection: Selection
  private let changes: SettingsChanges<UsageChange>
  private var watchers = 0
  private static let unreadable = "Couldn’t read the usage report."

  init(address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    let selection = Selection()
    self.selection = selection
    changes = SettingsChanges(address: address, cookie: cookie, http: http, unconfirmed: "Couldn’t confirm your change. Check again before changing a limit or a cost.",
                              isCurrent: isCurrent, onSignedOut: onSignedOut) {
      let month = await selection.month
      async let report = PreferenceRequest(path: month.map { "/api/v1/usage?month=\(PreferenceRequest.part($0))" } ?? "/api/v1/usage")
        .reply(http, address: address, cookie: cookie, unreadable: Self.unreadable, decode: UsageReport.decode)
      async let names = WorkspaceNames.reply(http, address: address, cookie: cookie, unreadable: Self.unreadable)
      return (await report).combined(with: await names) { UsageBook(report: $0, names: $1) }
    }
  }

  func suspend() { changes.suspend() }
  func activate() { changes.activate() }
  func invalidate() async { if watchers > 0 { await changes.invalidate() } }

  public func watch() async {
    if watchers == 0 { selection.month = nil }
    watchers += 1
    defer { watchers -= 1 }
    Task { await changes.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func refresh() async { changes.clearProblem(); await changes.refresh() }

  public func go(by offset: Int) async {
    guard let shown = shownMonth, let current = book?.report.currentMonth, offset < 0 ? canGoBack : canGoForward else { return }
    let next = UsageWords.shift(shown, by: offset)
    selection.month = next == current ? nil : next
    await refresh()
  }

  public func showThisMonth() async {
    selection.month = nil
    await refresh()
  }

  public func error(for target: UsageTarget) -> String? { errorTarget == target ? error : nil }

  public func acknowledgeSettled() { changes.forgetUnsettled() }

  public func abandon(_ target: UsageTarget) { changes.abandon(target) }

  @discardableResult public func set(_ change: UsageChange) async -> Bool {
    guard canChange, let names = book?.names, let request = Self.request(change) else { return false }
    return await changes.save(change, request: request, unreadable: Self.unreadable, decode: UsageReport.decode) { report in
      selection.month == nil ? UsageBook(report: report, names: names) : nil
    }
  }

  private static func request(_ change: UsageChange) -> PreferenceRequest? {
    switch change {
    case .budget(let source, let usd): .json("/api/v1/budgets", Limit(source: source, monthlyUsd: usd))
    case .addFixed(let name, let usd): .json("/api/v1/fixed-costs", Fixed(name: name, monthlyUsd: usd))
    case .removeFixed(let id): PreferenceRequest(path: "/api/v1/fixed-costs/\(PreferenceRequest.part(id))/remove", body: Data("{}".utf8))
    }
  }

  private struct Limit: Encodable {
    let source: String
    let monthlyUsd: Double?
    enum CodingKeys: CodingKey { case source, monthlyUsd }
    func encode(to encoder: Encoder) throws {
      var fields = encoder.container(keyedBy: CodingKeys.self)
      try fields.encode(source, forKey: .source)
      try fields.encode(monthlyUsd, forKey: .monthlyUsd)
    }
  }

  private struct Fixed: Encodable { let name: String; let monthlyUsd: Double }
}
