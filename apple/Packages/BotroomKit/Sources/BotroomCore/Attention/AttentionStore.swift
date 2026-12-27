import BotroomContract
import Foundation
import Observation

@MainActor
@Observable
public final class AttentionStore {
  public private(set) var snapshot: AttentionSnapshot?
  public private(set) var context: String?
  public private(set) var marking = false
  public private(set) var markFailed = false
  @ObservationIgnored private var seen: Set<String> = []
  @ObservationIgnored var changed: @MainActor () async -> Void = {}
  private let address: BotroomAddress
  private let cookie: String
  private let client: NotificationsClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool,
       onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address
    self.cookie = cookie
    self.client = NotificationsClient(http: http)
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
  }

  func adopt(_ latest: AttentionSnapshot) {
    if context != latest.context {
      seen = []
    }
    snapshot = latest
    context = latest.context
  }

  func endSession() {
    snapshot = nil
    seen = []
  }

  func markReceiptsRead(chatId: String, eventIds: [Int]) {
    guard !eventIds.isEmpty, let current = snapshot else { return }
    let next = current.markingReceiptsRead(chatId: chatId, eventIds: Set(eventIds))
    if next != current { snapshot = next }
  }

  public func canMarkAllRead(groups: [GroupSummary]) -> Bool { readThrough(groups) != nil }

  private func readThrough(_ groups: [GroupSummary]) -> Int? {
    snapshot?.resultsThrough ?? (groups.contains { $0.unread > 0 } ? 1 : nil)
  }

  public func markAllRead(groups: [GroupSummary]) async {
    guard !marking, let through = readThrough(groups), let context else { return }
    marking = true
    markFailed = false
    let marks = groups.filter { $0.unread > 0 }.map {
      Components.Schemas.AttentionReadThroughInput.GroupsPayloadPayload(groupId: $0.id, replyAt: max(0, Int($0.botReplyAt ?? 0)), through: max(0, $0.lastMessageId ?? 0))
    }
    let saved = await post("/api/v1/attention/read-through",
                           Components.Schemas.AttentionReadThroughInput(context: context, groups: marks.isEmpty ? nil : marks, through: through))
    marking = false
    markFailed = !saved
    await changed()
  }

  public func clearMarkFailure() { markFailed = false }

  static let failed: Set<String> = ["failed", "interrupted", "expired"]

  public func dismiss(_ item: WaitingItem) async -> Bool {
    guard let context, let target = item.dismissalTarget, let chatId = item.chatId else { return false }
    guard await post("/api/v1/attention/seen", Components.Schemas.AttentionSeenInput(chatId: chatId, context: context, runId: target)) else { return false }
    await changed()
    return snapshot?.items.contains(where: { $0.id == item.id }) != true
  }

  public func seeFailures(chatId: String, chats: [RunChat]) async {
    guard let context else { return }
    let run = chats.first { $0.id == chatId && Self.failed.contains($0.lastRunStatus ?? "") }?.lastRunId
    let wanted = ([run].compactMap { $0 } + (snapshot?.failedJobs(chatId: chatId) ?? [])).filter { !seen.contains($0) }
    guard !wanted.isEmpty else { return }
    for id in wanted {
      seen.insert(id)
      if await !post("/api/v1/attention/seen", Components.Schemas.AttentionSeenInput(chatId: chatId, context: context, runId: id)) { seen.remove(id) }
    }
    await changed()
  }

  @discardableResult private func post(_ path: String, _ body: some Encodable & Sendable) async -> Bool {
    guard isCurrent() else { return false }
    switch await client.sendData("POST", path, body: body, address: address, cookie: cookie) {
    case .success: return isCurrent()
    case .failure(.signedOut):
      if isCurrent() { onSignedOut() }
      return false
    case .failure: return false
    }
  }
}
