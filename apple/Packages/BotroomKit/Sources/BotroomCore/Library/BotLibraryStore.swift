import Foundation
import Observation

@MainActor @Observable
public final class BotLibraryStore {
  public let botId: String
  public private(set) var notice: String?
  public private(set) var pageProblem: String?
  public private(set) var changingPage: (id: String, change: PageChange)?
  public private(set) var changingItem: String?
  public internal(set) var makingPage: String?
  public internal(set) var cardProblems: [String: String] = [:]
  public var items: [LibraryFile]? { files.value }
  public var pages: BotPages? { published.value }
  public var filesError: String? { files.error }
  public var filesFresh: Bool { files.fresh }
  public var filesBusy: Bool { files.busy }
  public var canChangePages: Bool { published.canChange && changingPage == nil }

  nonisolated static let unreadableFiles = "The Library did not load. Try again."
  nonisolated static let unreadablePages = "Pages did not load. Try again."
  static let unconfirmedPage = "Botroom did not confirm the page change. Check the page and try again."
  static let unconfirmedRemoval = "Botroom did not confirm the removal. Try again."
  static let unconfirmedDeletion = "Botroom did not confirm the deletion. Try again."

  let address: BotroomAddress
  let cookie: String
  let http: any HTTPClient
  let context: @MainActor () -> String?
  private let isCurrent: @MainActor () -> Bool
  private let files: PreferenceReadback<[LibraryFile]>
  let published: PreferenceReadback<BotPages>
  private(set) var generation = 0
  private var watchers = 0
  var pageWatchers = 0

  init(botId: String, address: BotroomAddress, cookie: String, http: any HTTPClient, context: @escaping @MainActor () -> String?,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.address = address; self.cookie = cookie; self.http = http; self.context = context; self.isCurrent = isCurrent
    let bot = CommandClient.part(botId)
    files = PreferenceReadback(unconfirmed: Self.unconfirmedRemoval, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await PreferenceRequest(path: "/api/v1/bots/\(bot)/library").reply(http, address: address, cookie: cookie, unreadable: Self.unreadableFiles, decode: LibraryFile.decode)
    }
    published = PreferenceReadback(unconfirmed: Self.unconfirmedPage, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await PreferenceRequest(path: "/api/v1/pages?bot=\(bot)").reply(http, address: address, cookie: cookie, unreadable: Self.unreadablePages, decode: BotPages.decode)
    }
  }

  func suspend() {
    files.suspend(); published.suspend(); generation &+= 1
    notice = nil; pageProblem = nil; changingPage = nil; changingItem = nil; makingPage = nil; cardProblems = [:]
  }

  func activate() { files.activate(); published.activate() }
  func invalidate() async {
    if watchers > 0 { await refresh() } else if pageWatchers > 0 { await published.refresh() }
  }

  public func refresh() async {
    async let one: Void = files.refresh()
    async let two: Void = published.refresh()
    _ = await (one, two)
  }

  public func dismissNotice() { notice = nil }
  public func say(_ words: String) { notice = words }

  public func watch() async {
    if watchers == 0 { notice = nil; pageProblem = nil }
    watchers += 1
    defer { watchers -= 1 }
    Task { await refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  @discardableResult public func remove(_ item: LibraryFile) async -> ChangeOutcome {
    await changeItem(item, path: "remove", unconfirmed: Self.unconfirmedRemoval, decode: Self.removed) { [self] in
      switch await now() {
      case .value(let items): !items.contains { $0.id == item.id }
      case .signedOut, .failed: nil
      }
    }.0
  }

  @discardableResult public func deleteRequest(_ item: LibraryFile) async -> ChangeOutcome {
    let (outcome, receipt) = await changeItem(item, path: "delete-request", unconfirmed: Self.unconfirmedDeletion, decode: LibraryDeletion.decode) { [self] in
      switch await now() {
      case .value(let items): items.contains { $0.id == item.id } ? false : item.requestSize == 1 ? true : nil
      case .signedOut, .failed: nil
      }
    }
    guard outcome == .done else { return outcome }
    guard let receipt else { return .done }
    if receipt.failed > 0 { return .refused("\(receipt.words) Try again when the computer with the Google sign-in is online.") }
    notice = receipt.words
    return .done
  }

  @discardableResult public func change(_ page: BotPage, _ change: PageChange) async -> ChangeOutcome {
    guard changingPage == nil else { return .dropped }
    let started = generation
    changingPage = (page.id, change); pageProblem = nil; notice = nil
    defer { if started == generation { changingPage = nil } }
    if !published.fresh, !published.busy { await published.refresh() }
    await published.settle()
    guard published.canChange else { return fail(change, published.error ?? PreferenceRequest.unreachable, started) }
    if change.landed(pages?.pages.first { $0.id == page.id }) { return .done }
    guard let request = PreferenceRequest.json("/api/v1/pages/\(CommandClient.part(page.id))/\(change.path)", PageChangeBody(change, context: context() ?? "")) else { return .dropped }
    var read: BotPages?
    let bot = CommandClient.part(botId)
    let (outcome, _) = await published.change(unconfirmed: Self.unconfirmedPage, send: {
      await request.changeReply(http, address: address, cookie: cookie, unreadable: Self.unconfirmedPage, decode: BotPages.one)
    }, landed: {
      let reply = await PreferenceRequest(path: "/api/v1/pages?bot=\(bot)").reply(http, address: address, cookie: cookie, unreadable: Self.unreadablePages, decode: BotPages.decode)
      if case .value(let now) = reply { read = now }
      return read.map { now in change.landed(now.pages.first { $0.id == page.id }) }
    })
    guard started == generation else { return .dropped }
    if case .refused(let message) = outcome { return fail(change, message, started) }
    return outcome
  }

  private func fail(_ change: PageChange, _ message: String, _ started: Int) -> ChangeOutcome {
    guard started == generation else { return .dropped }
    if let failure = change.failure { pageProblem = "\(failure) \(message)" }
    return .refused(message)
  }

  private func changeItem<Receipt: Sendable>(_ item: LibraryFile, path: String, unconfirmed: String, decode: @escaping @Sendable (Data) -> Receipt?,
                                             landed: () async -> Bool?) async -> (ChangeOutcome, Receipt?) {
    guard changingItem == nil else { return (.dropped, nil) }
    let started = generation
    changingItem = item.id; notice = nil
    defer { if started == generation { changingItem = nil } }
    if !files.fresh, !files.busy { await files.refresh() }
    await files.settle()
    guard files.canChange else { return (.refused(files.error ?? PreferenceRequest.unreachable), nil) }
    guard let now = items, now.contains(where: { $0.id == item.id }) else { return (.done, nil) }
    guard var request = PreferenceRequest.json("/api/v1/library/\(CommandClient.part(item.id))/\(path)", ["context": context() ?? ""]) else { return (.dropped, nil) }
    request.timeout = 120
    let sent = request
    let result = await files.change(unconfirmed: unconfirmed, send: {
      await sent.changeReply(http, address: address, cookie: cookie, unreadable: unconfirmed, decode: decode)
    }, landed: landed)
    return started == generation ? result : (.dropped, nil)
  }

  private func now() async -> PreferenceReply<[LibraryFile]> {
    await PreferenceRequest(path: "/api/v1/bots/\(CommandClient.part(botId))/library")
      .reply(http, address: address, cookie: cookie, unreadable: Self.unreadableFiles, decode: LibraryFile.decode)
  }

  private nonisolated static func removed(_ body: Data) -> Bool? {
    struct Wire: Decodable { struct Body: Decodable { let removed: Bool }; let data: Body }
    return (try? JSONDecoder().decode(Wire.self, from: body)).flatMap { $0.data.removed ? true : nil }
  }
}
