import Foundation
import Observation

@MainActor @Observable
public final class BotRequestsStore {
  public let botId: String
  public private(set) var saving: String?
  public private(set) var problems: [String: String] = [:]
  public var list: RequestList? { readback.value }
  public var fresh: Bool { readback.fresh }
  public var busy: Bool { readback.busy }
  public var readError: String? { readback.error }

  nonisolated static let unreadable = "Try again."
  static let unconfirmed = "Couldn’t confirm it. Try again."
  nonisolated static let pageSize = 40

  @MainActor private final class Pages { var wanted = 1 }

  private let access: PanelAccess
  private let chatId: @MainActor (String) -> String?
  private let isCurrent: @MainActor () -> Bool
  private let readback: PreferenceReadback<RequestList>
  private let pages = Pages()
  private var generation = 0
  private var watchers = 0

  init(botId: String, access: PanelAccess, chatId: @escaping @MainActor (String) -> String?, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.botId = botId; self.access = access; self.chatId = chatId; self.isCurrent = isCurrent
    let pages = pages
    readback = PreferenceReadback(unconfirmed: Self.unconfirmed, isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await Self.read(access, chat: await chatId(botId), pages: await pages.wanted)
    }
  }

  func suspend() {
    readback.suspend(); generation &+= 1
    saving = nil; problems = [:]; pages.wanted = 1
  }

  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }

  public func refresh() async { await readback.refresh() }

  public func loadMore() async {
    guard list?.next != nil, !busy else { return }
    pages.wanted += 1
    await readback.refresh()
  }

  public func watch() async {
    if watchers == 0 { problems = [:]; pages.wanted = 1 }
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  @discardableResult public func couldHaveFound(_ request: UserRequest) async -> ChangeOutcome {
    guard saving == nil, request.offersFeedback || request.unneeded != nil, let chat = list?.chatId,
          let body = PreferenceRequest.json("\(Self.path(chat))/question-feedback", ["requestId": request.id]) else { return .dropped }
    let started = generation
    saving = request.id; problems[request.id] = nil
    defer { if started == generation { saving = nil } }
    let ready = await readback.ready()
    guard started == generation, isCurrent() else { return .dropped }
    guard ready, list?.chatId == chat, chatId(botId) == chat else {
      problems[request.id] = readback.error ?? PreferenceRequest.unreachable
      return .refused(problems[request.id] ?? "")
    }
    if list?.requests.first(where: { $0.id == request.id })?.unneeded == true { return .done }
    let access = access, wanted = pages.wanted
    let outcome = await readback.change(unconfirmed: Self.unconfirmed, send: {
      await access.change(body, unreadable: Self.unconfirmed) { Self.marked($0, request.id) }
    }, landed: {
      switch await Self.read(access, chat: chat, pages: wanted) {
      case .value(let now): now.requests.first { $0.id == request.id }?.unneeded == true
      case .signedOut, .failed: nil
      }
    }).0
    guard started == generation else { return .dropped }
    if case .refused(let message) = outcome { problems[request.id] = message }
    return outcome
  }

  private nonisolated static func read(_ access: PanelAccess, chat: String?, pages: Int) async -> PreferenceReply<RequestList> {
    guard let chat else { return .value(.none) }
    var held: RequestList?
    var offset = 0
    for _ in 0..<max(1, pages) {
      let reply = await access.read("\(path(chat))/requests?offset=\(offset)&limit=\(pageSize)", unreadable: unreadable) { RequestList.decode($0, chatId: chat) }
      guard case .value(let page) = reply else { return reply }
      held = held?.adding(page) ?? page
      guard let next = page.next, next > offset else { break }
      offset = next
    }
    return .value(held ?? .none)
  }

  private nonisolated static func path(_ chat: String) -> String { "/api/v1/chats/\(CommandClient.part(chat))" }
  private nonisolated static func marked(_ body: Data, _ id: String) -> Bool? {
    guard let data = PanelAccess.data(body), data["requestId"] as? String == id, data["unneeded"] as? Bool == true else { return nil }
    return true
  }
}
