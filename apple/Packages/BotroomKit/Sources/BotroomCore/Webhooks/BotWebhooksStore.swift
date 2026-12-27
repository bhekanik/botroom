import Foundation
import Observation

public enum WebhookActionResult<Value: Equatable & Sendable>: Equatable, Sendable {
  case success(Value)
  case failed(String)
  case dropped
}

@MainActor @Observable
public final class BotWebhooksStore {
  public let botId: String
  public private(set) var deliveries: [String: [WebhookDelivery]] = [:]
  public private(set) var togglingId: String?
  public private(set) var problem: String?
  public private(set) var notice: String?
  public var value: BotWebhooksSnapshot? { readback.value }
  public var webhooks: [WebhookTrigger] { value?.webhooks ?? [] }
  public var busy: Bool { readback.busy }
  public var fresh: Bool { readback.fresh }
  public var readError: String? { readback.error }

  nonisolated static let unreadable = "Could not read Botroom's webhook response. Try again."
  static let unconfirmed = "Could not confirm your webhook change. Check again."
  static let noChat = "Could not open a conversation with this bot. Try again."

  private let access: PanelAccess
  private let chatId: @MainActor (String) -> String?
  private let openChat: @MainActor (String) async -> String?
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  private let readback: PreferenceReadback<BotWebhooksSnapshot>
  private var watchers = 0
  private var generation = 0

  init(
    botId: String,
    access: PanelAccess,
    chatId: @escaping @MainActor (String) -> String?,
    openChat: @escaping @MainActor (String) async -> String?,
    isCurrent: @escaping @MainActor () -> Bool,
    onSignedOut: @escaping @MainActor () -> Void
  ) {
    self.botId = botId
    self.access = access
    self.chatId = chatId
    self.openChat = openChat
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    readback = PreferenceReadback(
      unconfirmed: Self.unconfirmed,
      isCurrent: isCurrent,
      onSignedOut: onSignedOut
    ) {
      await access.read(
        "/api/v1/bots/\(CommandClient.part(botId))/webhooks",
        unreadable: Self.unreadable,
        decode: WebhookEnvelope<BotWebhooksSnapshot>.decode
      )
    }
  }

  func suspend() {
    deliveries.removeAll()
    readback.suspend()
    generation &+= 1
    togglingId = nil
    problem = nil
    notice = nil
  }

  func activate() { readback.activate() }
  func invalidate() async { if watchers > 0 { await readback.invalidate() } }

  public func refresh() async {
    problem = nil
    await readback.refresh()
  }

  public func clearProblem() { problem = nil }
  public func dismissNotice() { notice = nil }

  public func watch() async {
    if watchers == 0 { problem = nil }
    watchers += 1
    defer { watchers -= 1 }
    Task { await readback.refresh() }
    while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
  }

  private func resolveChatId() async -> String? {
    if let existing = chatId(botId), !existing.isEmpty { return existing }
    return await openChat(botId)
  }

  public func createWebhook(_ input: WebhookCreateInput) async -> WebhookActionResult<WebhookCreatedResult> {
    let started = generation
    guard let targetChat = await resolveChatId() else {
      return .failed(Self.noChat)
    }
    guard started == generation, isCurrent() else { return .dropped }
    guard let request = PreferenceRequest.json(
      "/api/v1/chats/\(CommandClient.part(targetChat))/webhooks",
      input
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookCreatedResult>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let created):
      await readback.refresh()
      notice = "App trigger created"
      return .success(created)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      return .failed(message)
    }
  }

  public func createAppTrigger(_ input: AppTriggerCreateInput) async -> WebhookActionResult<AppTriggerCreatedResult> {
    let started = generation
    guard let targetChat = await resolveChatId() else {
      return .failed(Self.noChat)
    }
    guard started == generation, isCurrent() else { return .dropped }
    guard let request = PreferenceRequest.json(
      "/api/v1/chats/\(CommandClient.part(targetChat))/app-triggers",
      input
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<AppTriggerCreatedResult>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let created):
      await readback.refresh()
      notice = "App trigger created"
      return .success(created)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      return .failed(message)
    }
  }

  public func editWebhook(_ trigger: WebhookTrigger, input: WebhookEditInput) async -> WebhookActionResult<WebhookTrigger> {
    let started = generation
    guard let request = PreferenceRequest.json(
      "/api/v1/webhooks/\(CommandClient.part(trigger.id))/edit",
      input
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookTrigger>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let updated):
      await readback.refresh()
      notice = "Trigger saved"
      return .success(updated)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      return .failed(message)
    }
  }

  @discardableResult
  public func setEnabled(_ trigger: WebhookTrigger, _ enabled: Bool) async -> WebhookActionResult<WebhookTrigger> {
    let started = generation
    togglingId = trigger.id
    problem = nil
    defer { if started == generation, togglingId == trigger.id { togglingId = nil } }
    struct Body: Encodable, Sendable { let enabled: Bool }
    guard let request = PreferenceRequest.json(
      "/api/v1/webhooks/\(CommandClient.part(trigger.id))/enabled",
      Body(enabled: enabled)
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookTrigger>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let updated):
      await readback.refresh()
      notice = "Trigger saved"
      return .success(updated)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      problem = message
      return .failed(message)
    }
  }

  public func deleteWebhook(_ trigger: WebhookTrigger) async -> WebhookActionResult<WebhookDeletedResult> {
    let started = generation
    struct Body: Encodable, Sendable { let expectedRevision: Int }
    guard let request = PreferenceRequest.json(
      "/api/v1/webhooks/\(CommandClient.part(trigger.id))/delete",
      Body(expectedRevision: trigger.revision)
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookDeletedResult>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let deleted):
      deliveries[trigger.id] = nil
      await readback.refresh()
      notice = "Trigger deleted"
      return .success(deleted)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      return .failed(message)
    }
  }

  public func rotateSecret(_ trigger: WebhookTrigger) async -> WebhookActionResult<WebhookSecretRotatedResult> {
    let started = generation
    guard let request = PreferenceRequest.json(
      "/api/v1/webhooks/\(CommandClient.part(trigger.id))/rotate-secret",
      [String: String]()
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookSecretRotatedResult>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let rotated):
      await readback.refresh()
      return .success(rotated)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      return .failed(message)
    }
  }

  public func setTestCapture(_ trigger: WebhookTrigger, durationSeconds: Int) async -> WebhookActionResult<WebhookTrigger> {
    let started = generation
    struct Body: Encodable, Sendable { let durationSeconds: Int }
    guard let request = PreferenceRequest.json(
      "/api/v1/webhooks/\(CommandClient.part(trigger.id))/test-capture",
      Body(durationSeconds: max(0, min(900, durationSeconds)))
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookTrigger>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let updated):
      await readback.refresh()
      notice = "Trigger saved"
      return .success(updated)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      return .failed(message)
    }
  }

  public func loadDeliveries(for triggerId: String) async -> WebhookActionResult<[WebhookDelivery]> {
    let started = generation
    let reply = await access.read(
      "/api/v1/webhooks/\(CommandClient.part(triggerId))/deliveries",
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookDeliveriesResult>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let result):
      guard !Task.isCancelled else { return .dropped }
      deliveries[triggerId] = result.deliveries
      return .success(result.deliveries)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .failed(let message):
      return .failed(message)
    }
  }

  public func replayDelivery(
    triggerId: String,
    deliveryId: String,
    operationId: String = CommandClient.newOperationId()
  ) async -> WebhookActionResult<WebhookDelivery> {
    let started = generation
    struct Body: Encodable, Sendable { let operationId: String }
    guard let request = PreferenceRequest.json(
      "/api/v1/webhook-deliveries/\(CommandClient.part(deliveryId))/replay",
      Body(operationId: operationId)
    ) else { return .dropped }
    let reply = await access.change(
      request,
      unreadable: Self.unreadable,
      decode: WebhookEnvelope<WebhookReplayedResult>.decode
    )
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let replayed):
      return .success(replayed.delivery)
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message), .lost(let message):
      return .failed(message)
    }
  }
}
