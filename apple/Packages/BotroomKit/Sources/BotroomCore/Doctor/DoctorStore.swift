import Foundation
import Observation

public enum DoctorFilter: String, CaseIterable, Identifiable, Sendable {
  case all, waiting, healed, gaveUp = "gave_up", notRetried = "not_retried", judged
  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .all: "All"
    case .waiting: "Waiting"
    case .healed: "Healed"
    case .gaveUp: "Gave up"
    case .notRetried: "Not retried"
    case .judged: "Judged"
    }
  }
}

@MainActor @Observable
public final class DoctorStore {
  public struct More: Equatable, Sendable {
    public internal(set) var cases: [DoctorCase] = []
    public internal(set) var loading = false
    public internal(set) var failed = false
    var pages = 0
    var next: String?
  }

  public enum Key {
    public static let enabled = "enabled"
    public static let nightly = "nightly"
  }

  public private(set) var running = false
  public private(set) var ranNow: String?
  public private(set) var runProblem: String?
  public private(set) var more: [DoctorFilter: More] = [:]
  public private(set) var skips: [String: DoctorSkipState] = [:]
  private let account: ServiceAccount
  @ObservationIgnored private var pages: [DoctorFilter: ServicePage<DoctorOverview>] = [:]
  @ObservationIgnored private var details: [String: ServicePage<DoctorCaseDetail>] = [:]
  @ObservationIgnored private var generation = 0
  private static let root = "/api/v1/doctor"

  init(_ account: ServiceAccount) { self.account = account }

  public func page(_ filter: DoctorFilter) -> ServicePage<DoctorOverview> {
    if let held = pages[filter] { return held }
    let made = ServicePage(account: account, path: Self.path(filter, cursor: nil), unreadable: "Couldn’t load Doctor. Try again.", decode: ServiceEnvelope<DoctorOverview>.decode)
    pages[filter] = made
    return made
  }

  public func detail(_ id: String) -> ServicePage<DoctorCaseDetail> {
    if let held = details[id] { return held }
    let made = ServicePage(account: account, path: "\(Self.root)/case?id=\(PreferenceRequest.part(id))", unreadable: "Couldn’t load this Doctor case. Try again.",
                           decode: ServiceEnvelope<DoctorCaseDetail>.decode)
    details[id] = made
    return made
  }

  func suspend() {
    generation &+= 1
    if running { running = false; runProblem = ServicePage<DoctorOverview>.unconfirmed }
    for page in pages.values { page.suspend() }
    for page in details.values { page.suspend() }
    for filter in more.keys { more[filter]?.loading = false }
    for chatId in skips.keys where skips[chatId]?.pending == true { skips[chatId] = DoctorSkipState(problem: Self.skipUnconfirmed) }
  }

  func activate() {
    for page in pages.values { page.activate() }
    for page in details.values { page.activate() }
  }

  func invalidate() async {
    for page in pages.values { await page.invalidate() }
    for page in details.values { await page.invalidate() }
  }

  public func cases(_ filter: DoctorFilter) -> [DoctorCase] {
    let first = page(filter).value?.cases ?? []
    let known = Set(first.map(\.id))
    return first + (more[filter]?.cases.filter { !known.contains($0.id) } ?? [])
  }

  public func hasMore(_ filter: DoctorFilter) -> Bool {
    if let held = more[filter], held.pages > 0 { return held.next != nil }
    return page(filter).value?.next != nil
  }

  public func loadMore(_ filter: DoctorFilter) async {
    guard hasMore(filter), more[filter]?.loading != true else { return }
    let held = more[filter].flatMap { $0.pages > 0 ? $0 : nil } ?? More(next: page(filter).value?.next)
    await load(filter, after: held, pages: 1)
  }

  public func reload(_ filter: DoctorFilter) async {
    guard let held = more[filter], held.pages > 0, !held.loading else { return }
    await load(filter, after: More(next: page(filter).value?.next), pages: held.pages)
  }

  private func load(_ filter: DoctorFilter, after start: More, pages count: Int) async {
    let started = generation
    more[filter, default: start].loading = true
    more[filter]?.failed = false
    var loaded = start
    for _ in 0..<count {
      guard let cursor = loaded.next else { break }
      let reply: PreferenceReply<DoctorOverview> = await account.reply(Self.path(filter, cursor: cursor), unreadable: "Couldn’t load more cases.", decode: ServiceEnvelope<DoctorOverview>.decode)
      guard generation == started, account.isCurrent() else { return }
      switch reply {
      case .value(let overview):
        loaded.cases += overview.cases
        loaded.next = overview.next
        loaded.pages += 1
      case .signedOut: account.onSignedOut(); return
      case .failed:
        more[filter]?.loading = false
        more[filter]?.failed = true
        return
      }
    }
    loaded.loading = false
    loaded.failed = false
    more[filter] = loaded
  }

  @discardableResult public func turn(_ on: Bool, filter: DoctorFilter) async -> Bool {
    struct Body: Encodable { let enabled: Bool; let expectedRevision: Int }
    guard let value = page(filter).value else { return false }
    return await change(Key.enabled, filter, "settings", Body(enabled: on, expectedRevision: value.settings.revision)) { _, now in now.enabled == on }
  }

  @discardableResult public func setNightly(_ time: String, from opened: DoctorOverview.Nightly, filter: DoctorFilter) async -> Bool {
    struct Body: Encodable { let nightlyTime: String; let expectedRevision: Int }
    guard time.range(of: #"^([01]\d|2[0-3]):[0-5]\d$"#, options: .regularExpression) != nil, time != opened.time else { return false }
    return await change(Key.nightly, filter, "settings", Body(nightlyTime: time, expectedRevision: opened.revision)) { _, now in now.nightly?.time == time }
  }

  @discardableResult public func runNow(filter: DoctorFilter) async -> Bool {
    guard !running, account.isCurrent(), page(filter).fresh, let before = page(filter).value else { return false }
    let started = generation
    running = true; ranNow = nil; runProblem = nil
    defer { if generation == started { running = false } }
    let request = PreferenceRequest.service("\(Self.root)/run", timeout: 300)
    let reply: ChangeReply<DoctorRan> = await request.changeReply(account.http, address: account.address, cookie: account.cookie, unreadable: "", decode: ServiceEnvelope<DoctorRan>.decode)
    guard generation == started, account.isCurrent() else { return false }
    if case .signedOut = reply { account.onSignedOut(); return false }
    if case .refused(let message) = reply { runProblem = message }
    for page in pages.values { await page.invalidate(unwatched: true) }
    guard generation == started else { return false }
    switch reply {
    case .value(let ran): ranNow = ran.ranNow.words
    case .lost:
      let now = page(filter).fresh ? page(filter).value?.nightly?.last : nil
      if let now, now.at != before.nightly?.last?.at { ranNow = now.counts.words } else { runProblem = ServicePage<DoctorOverview>.unconfirmed }
    case .refused, .signedOut: break
    }
    return ranNow != nil
  }

  static let skipUnconfirmed = "Couldn’t confirm the skipped retry. Try again."

  public enum ChatDoctorRead: Sendable { case read(ChatDoctor?), failed }

  public func skip(chatId: String, actionId: String, readBack: @MainActor () async -> ChatDoctorRead) async {
    struct Body: Encodable { let actionId: String }
    guard skips[chatId]?.pending != true, account.isCurrent(),
          let request = PreferenceRequest.service("/api/v1/chats/\(CommandClient.part(chatId))/doctor/skip", Body(actionId: actionId)) else { return }
    let started = generation
    skips[chatId] = DoctorSkipState(pending: true)
    let reply: ChangeReply<DoctorSkipped> = await request.changeReply(account.http, address: account.address, cookie: account.cookie,
                                                                      unreadable: Self.skipUnconfirmed, decode: DoctorSkipped.decode)
    guard generation == started, account.isCurrent() else { return }
    if case .signedOut = reply { skips[chatId] = nil; account.onSignedOut(); return }
    let now = await readBack()
    guard generation == started, account.isCurrent() else { return }
    switch (reply, now) {
    case (.value, _): skips[chatId] = nil
    case (.refused(let message), _): skips[chatId] = DoctorSkipState(problem: message)
    case (.lost, .read(let doctor)) where doctor?.actionId != actionId: skips[chatId] = nil
    case (.lost(let message), _): skips[chatId] = DoctorSkipState(problem: message)
    case (.signedOut, _): break
    }
  }

  private func change(_ key: String, _ filter: DoctorFilter, _ path: String, _ body: some Encodable, landed: @escaping (DoctorOverview, DoctorOverview) -> Bool) async -> Bool {
    let done = await page(filter).change(key, .service("\(Self.root)/\(path)", body), decode: { _ in true }, adopt: { _ in nil }, landed: landed) != nil
    if done { await refreshOthers(filter) }
    return done
  }

  private func refreshOthers(_ filter: DoctorFilter) async {
    for (other, page) in pages where other != filter { await page.invalidate(unwatched: true) }
  }

  private static func path(_ filter: DoctorFilter, cursor: String?) -> String {
    let query = [filter == .all ? nil : "status=\(filter.rawValue)", cursor.map { "cursor=\(PreferenceRequest.part($0))" }].compactMap { $0 }
    return query.isEmpty ? root : "\(root)?\(query.joined(separator: "&"))"
  }
}
