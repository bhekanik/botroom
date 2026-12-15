import BotroomContract
import Foundation
import Observation

@MainActor @Observable
public final class GroupRetryStore {
  public private(set) var sending: Set<String> = []
  private var problems: [String: String] = [:]
  private var retried: Set<String> = []
  private var lost: [String: Attempt] = [:]

  private struct Attempt { let model: ModelRef?; let operationId: String }
  private enum Reading { case movedOn, unchanged, unread, signedOut }

  private let groupId: String
  private let address: BotroomAddress
  private let cookie: String
  private let client: GroupClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let refresh: @MainActor () async -> Void
  private var invalidated = false

  init(groupId: String, address: BotroomAddress, cookie: String, client: GroupClient, isCurrent: @escaping @MainActor () -> Bool,
       onSignedOut: @escaping @MainActor () -> Void, refresh: @escaping @MainActor () async -> Void) {
    self.groupId = groupId
    self.address = address
    self.cookie = cookie
    self.client = client
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    self.refresh = refresh
  }

  func invalidate() { invalidated = true }

  public func problem(for runId: String) -> String? { problems[runId] }

  public func canRetry(_ retry: GroupConversation.Retry) -> Bool {
    !invalidated && isCurrent() && retry.canRetry && !sending.contains(retry.botId) && !retried.contains(retry.runId)
  }

  public func retry(_ retry: GroupConversation.Retry, model: ModelRef? = nil) async {
    guard canRetry(retry) else { return }
    sending.insert(retry.botId)
    problems[retry.runId] = nil
    defer { sending.remove(retry.botId) }
    if lost[retry.runId] != nil {
      switch await reading(retry) {
      case .movedOn: await settled(retry); return
      case .unread: unconfirmed(retry); return
      case .signedOut: return
      case .unchanged: break
      }
    }
    let held = lost[retry.runId]
    let attempt = held.map { $0.model == model ? $0 : Attempt(model: model, operationId: CommandClient.newOperationId()) }
      ?? Attempt(model: model, operationId: CommandClient.newOperationId())
    guard let body = try? JSONEncoder().encode(Components.Schemas.GroupRetry(
      botId: retry.botId, model: model.map { .init(id: $0.model, provider: $0.provider) }, operationId: attempt.operationId)) else { return }
    lost[retry.runId] = attempt
    let reply: PreferenceReply<Bool> = await PreferenceRequest(path: "/api/v1/groups/\(CommandClient.part(groupId))/retry", body: body)
      .reply(client.http, address: address, cookie: cookie, unreadable: "Could not read Botroom's response. Check again.") { data in
        (try? JSONDecoder().decode(Components.Schemas.ChatRetriedEnvelope.self, from: data)) == nil ? nil : true
      }
    guard !invalidated, isCurrent() else { return }
    switch reply {
    case .value: await settled(retry)
    case .signedOut: onSignedOut()
    case .failed(let message):
      switch await reading(retry) {
      case .movedOn: await settled(retry)
      case .unchanged: problems[retry.runId] = message
      case .unread: unconfirmed(retry)
      case .signedOut: break
      }
    }
  }

  private func settled(_ retry: GroupConversation.Retry) async {
    lost[retry.runId] = nil
    retried.insert(retry.runId)
    await refresh()
  }

  private func unconfirmed(_ retry: GroupConversation.Retry) {
    problems[retry.runId] = "Could not confirm whether this reply was retried. Retry checks first."
  }

  private func reading(_ retry: GroupConversation.Retry) async -> Reading {
    do {
      let page = try await client.page(address, cookie: cookie, groupId: groupId)
      guard !invalidated, isCurrent() else { return .unread }
      return page.retry.contains { $0.botId == retry.botId && $0.runId == retry.runId } ? .unchanged : .movedOn
    } catch .signedOut {
      if !invalidated, isCurrent() { onSignedOut() }
      return .signedOut
    } catch { return .unread }
  }
}
