import Foundation

extension BotLibraryStore {
  public func page(fromCall callId: String) -> BotPage? { pages?.pages.first { $0.fromCall == callId && $0.status != .deleted } }

  public func page(_ id: String) -> BotPage? { pages?.pages.first { $0.id == id } }

  public func watchPages() async {
    pageWatchers += 1
    defer { pageWatchers -= 1 }
    if pages == nil { Task { await published.refresh() } }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  public func lookAgain(for pageId: String) async {
    guard pages != nil, page(pageId) == nil, !published.busy else { return }
    await published.refresh()
  }

  public var pagesSettled: Bool { published.fresh && !published.busy }

  @discardableResult public func makePage(chatId: String, callId: String) async -> ChangeOutcome {
    guard makingPage == nil else { return .dropped }
    let started = generation
    makingPage = callId
    cardProblems[callId] = nil
    defer { if started == generation { makingPage = nil } }
    if !published.fresh, !published.busy { await published.refresh() }
    await published.settle()
    guard started == generation else { return .dropped }
    guard published.canChange else { return failed(callId, published.error ?? PreferenceRequest.unreachable) }
    if page(fromCall: callId) != nil { return .done }
    guard let request = PreferenceRequest.json("/api/v1/chats/\(CommandClient.part(chatId))/pages", ["context": context() ?? "", "callId": callId]) else { return .dropped }
    let (outcome, _) = await published.change(unconfirmed: Self.unconfirmedPage, send: {
      await request.changeReply(http, address: address, cookie: cookie, unreadable: Self.unconfirmedPage, decode: BotPages.one)
    }, landed: {
      let reply = await PreferenceRequest(path: "/api/v1/pages?bot=\(CommandClient.part(botId))")
        .reply(http, address: address, cookie: cookie, unreadable: Self.unreadablePages, decode: BotPages.decode)
      guard case .value(let now) = reply else { return nil }
      return now.pages.contains { $0.fromCall == callId && $0.status != .deleted }
    })
    guard started == generation else { return .dropped }
    if case .refused(let words) = outcome { return failed(callId, words) }
    return outcome
  }

  private func failed(_ callId: String, _ words: String) -> ChangeOutcome {
    cardProblems[callId] = "Couldn’t make a page. \(words)"
    return .refused(words)
  }
}
