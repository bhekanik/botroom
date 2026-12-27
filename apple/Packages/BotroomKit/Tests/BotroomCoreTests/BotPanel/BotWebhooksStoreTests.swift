import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct BotWebhooksStoreTests {
  private func store(_ server: PanelServer, _ desk: PanelDesk = PanelDesk()) -> BotWebhooksStore {
    BotWebhooksStore(
      botId: "b",
      access: PanelFixture.access(server),
      chatId: { _ in desk.chat },
      openChat: { _ in desk.opened += 1; desk.chat = "chat-1"; return "chat-1" },
      isCurrent: { desk.current },
      onSignedOut: { desk.ended = true }
    )
  }

  private let listPath = "GET /api/v1/bots/b/webhooks"

  private func triggerJson(
    id: String = "wh_0123456789abcdef0123456789abcdef",
    label: String = "Stripe payments",
    sourceKind: String = "webhook",
    composioSlug: String? = nil,
    authMode: String = "stripe",
    enabled: Bool = true,
    revision: Int = 1,
    trustedSource: Bool = false,
    testCaptureUntil: String = "null"
  ) -> String {
    let slugField = composioSlug.map { #""\#($0)""# } ?? "null"
    return """
    {"id":"\(id)","botId":"b","chatId":"chat-1","label":"\(label)","prompt":"Summarize the event","sourceKind":"\(sourceKind)","composioSlug":\(slugField),"composioConnectionId":null,"composioTriggerId":null,"authMode":"\(authMode)","headerName":null,"filter":null,"debounceSeconds":10,"trustedSource":\(trustedSource),"enabled":\(enabled),"revision":\(revision),"testCaptureUntil":\(testCaptureUntil),"lastDeliveryAt":null,"lastWakeAt":null,"url":"https://room.example.com/api/webhooks/\(id)","publicUrlConfigured":true,"runsAsYou":true,"created":1794528000000,"updated":1794528000000}
    """
  }

  private func snapshotJson(webhooks: String = "", configured: Bool = true) -> String {
    """
    {"webhooks":[\(webhooks)],"webhookOrigin":"https://room.example.com","composioWebhookUrl":"https://room.example.com/api/webhooks/composio","composioWebhookConfigured":\(configured),"composioCatalog":[{"slug":"GOOGLESUPER_NEW_MESSAGE","app":"gmail","label":"New Gmail message","description":"Runs when a new email arrives","connectionId":"conn-1","remoteAccountId":"ca_1","identity":"bk@example.com","accountLabel":"Gmail","configFields":[{"key":"labelIds","label":"Label ID","placeholder":"INBOX","required":false}]}]}
    """
  }

  private func deliveryJson(id: String = "del_1", status: String = "delivered") -> String {
    """
    {"id":"\(id)","triggerId":"wh_0123456789abcdef0123456789abcdef","deliveryKey":"key-1","entityKey":"ent-1","status":"\(status)","httpStatus":200,"headers":{"x-event":"charge.succeeded"},"payloadPreview":"{\\"ok\\":true}","payloadJson":"{\\"ok\\":true}","matchReason":null,"runId":"run-1","wakeId":"wake-1","error":null,"receivedAt":1794528000000,"processedAt":1794528001000}
    """
  }

  @Test func readsWebhooksAndComposioCatalog() async throws {
    let generic = triggerJson()
    let app = triggerJson(
      id: "wh_abcdef0123456789abcdef0123456789",
      label: "Inbox triage",
      sourceKind: "composio",
      composioSlug: "GOOGLESUPER_NEW_MESSAGE",
      authMode: "standard_webhooks"
    )
    let server = PanelServer([listPath: [PanelFixture.ok(snapshotJson(webhooks: "\(generic),\(app)"))]])
    let webhooks = store(server)
    await webhooks.refresh()
    let value = try #require(webhooks.value)
    #expect(value.webhooks.count == 2)
    #expect(value.webhooks[0].isAppTrigger == false)
    #expect(value.webhooks[0].parsedAuthMode == .stripe)
    #expect(value.webhooks[1].isAppTrigger == true)
    #expect(value.webhooks[1].summaryLine().contains("GOOGLESUPER_NEW_MESSAGE"))
    #expect(value.isComposioWebhookConfigured == true)
    #expect(value.availableAppTriggers.first?.displayLabel == "New Gmail message (bk@example.com)")
  }

  @Test func createWebhookOpensChatAndReturnsOneTimeSecret() async throws {
    let desk = PanelDesk()
    desk.chat = nil
    let created = triggerJson()
    let server = PanelServer([
      listPath: [PanelFixture.ok(snapshotJson(webhooks: created))],
      "POST /api/v1/chats/chat-1/webhooks": [PanelFixture.ok(#"{"webhook":\#(created),"secret":"whsec_live_123","replayed":false}"#)]
    ])
    let webhooks = store(server, desk)
    let result = await webhooks.createWebhook(WebhookCreateInput(
      label: "Stripe payments",
      prompt: "Summarize the event",
      authMode: .stripe,
      debounceSeconds: 10,
      trustedSource: true,
      requestId: "req-1"
    ))
    #expect(desk.opened == 1)
    guard case .success(let reply) = result else {
      Issue.record("Expected success creating webhook")
      return
    }
    #expect(reply.secret == "whsec_live_123")
    #expect(reply.replayed == false)
    #expect(webhooks.webhooks.count == 1)
    #expect(try await server.body("/api/v1/chats/chat-1/webhooks")
      == #"{"authMode":"stripe","confirmed":true,"debounceSeconds":10,"label":"Stripe payments","prompt":"Summarize the event","requestId":"req-1","trustedSource":true}"#)
  }

  @Test func createAppTriggerPostsConfigAndSetsNotice() async throws {
    let app = triggerJson(sourceKind: "composio", composioSlug: "GOOGLESUPER_NEW_MESSAGE", authMode: "standard_webhooks")
    let server = PanelServer([
      listPath: [PanelFixture.ok(snapshotJson(webhooks: app))],
      "POST /api/v1/chats/chat-1/app-triggers": [PanelFixture.ok(#"{"webhook":\#(app),"replayed":false}"#)]
    ])
    let webhooks = store(server)
    let result = await webhooks.createAppTrigger(AppTriggerCreateInput(
      label: "Inbox triage",
      prompt: "Summarize urgent mail",
      connectionId: "conn-1",
      slug: "GOOGLESUPER_NEW_MESSAGE",
      config: ["labelIds": "INBOX"],
      debounceSeconds: 15,
      requestId: "req-app-1"
    ))
    guard case .success = result else {
      Issue.record("Expected success creating app trigger")
      return
    }
    #expect(webhooks.notice == "App trigger created")
    #expect(try await server.body("/api/v1/chats/chat-1/app-triggers")
      == #"{"config":{"labelIds":"INBOX"},"confirmed":true,"connectionId":"conn-1","debounceSeconds":15,"label":"Inbox triage","prompt":"Summarize urgent mail","requestId":"req-app-1","slug":"GOOGLESUPER_NEW_MESSAGE"}"#)
  }

  @Test func editCanClearFilterAndSendsExpectedRevision() async throws {
    let initial = triggerJson(revision: 4)
    let updated = triggerJson(label: "Updated", revision: 5)
    let server = PanelServer([
      listPath: [PanelFixture.ok(snapshotJson(webhooks: initial)), PanelFixture.ok(snapshotJson(webhooks: updated))],
      "POST /api/v1/webhooks/wh_0123456789abcdef0123456789abcdef/edit": [PanelFixture.ok(updated)]
    ])
    let webhooks = store(server)
    await webhooks.refresh()
    let trigger = try #require(webhooks.webhooks.first)
    let result = await webhooks.editWebhook(trigger, input: WebhookEditInput(
      label: "Updated",
      clearFilter: true,
      expectedRevision: 4
    ))
    guard case .success(let edited) = result else {
      Issue.record("Expected success editing webhook")
      return
    }
    #expect(edited.revision == 5)
    #expect(webhooks.notice == "Trigger saved")
    #expect(try await server.body("/api/v1/webhooks/wh_0123456789abcdef0123456789abcdef/edit")
      == #"{"expectedRevision":4,"filter":null,"label":"Updated"}"#)
  }

  @Test func toggleRotateCaptureDeliveriesReplayAndDeleteUseContractRoutes() async throws {
    let id = "wh_0123456789abcdef0123456789abcdef"
    let base = triggerJson(id: id, revision: 2)
    let paused = triggerJson(id: id, enabled: false, revision: 3)
    let listening = triggerJson(id: id, revision: 4, testCaptureUntil: "1994528000000")
    let del = deliveryJson(id: "del_42", status: "test_captured")
    let replayed = deliveryJson(id: "del_42", status: "dispatched")
    let server = PanelServer([
      listPath: [
        PanelFixture.ok(snapshotJson(webhooks: base)),
        PanelFixture.ok(snapshotJson(webhooks: paused)),
        PanelFixture.ok(snapshotJson(webhooks: base)),
        PanelFixture.ok(snapshotJson(webhooks: listening)),
        PanelFixture.ok(snapshotJson(webhooks: ""))
      ],
      "POST /api/v1/webhooks/\(id)/enabled": [PanelFixture.ok(paused)],
      "POST /api/v1/webhooks/\(id)/rotate-secret": [PanelFixture.ok(#"{"webhook":\#(base),"secret":"whsec_rotated_999"}"#)],
      "POST /api/v1/webhooks/\(id)/test-capture": [PanelFixture.ok(listening)],
      "GET /api/v1/webhooks/\(id)/deliveries": [PanelFixture.ok(#"{"deliveries":[\#(del)]}"#)],
      "POST /api/v1/webhook-deliveries/del_42/replay": [PanelFixture.ok(#"{"delivery":\#(replayed)}"#)],
      "POST /api/v1/webhooks/\(id)/delete": [PanelFixture.ok(#"{"id":"\#(id)","deleted":true}"#)]
    ])
    let webhooks = store(server)
    await webhooks.refresh()
    let trigger = try #require(webhooks.webhooks.first)

    guard case .success(let afterPause) = await webhooks.setEnabled(trigger, false) else {
      Issue.record("setEnabled failed")
      return
    }
    #expect(afterPause.enabled == false)

    guard case .success(let rotated) = await webhooks.rotateSecret(trigger) else {
      Issue.record("rotateSecret failed")
      return
    }
    #expect(rotated.secret == "whsec_rotated_999")

    guard case .success(let armed) = await webhooks.setTestCapture(trigger, durationSeconds: 9999) else {
      Issue.record("setTestCapture failed")
      return
    }
    #expect(armed.testCaptureUntil == 1_994_528_000_000)
    #expect(try await server.body("/api/v1/webhooks/\(id)/test-capture") == #"{"durationSeconds":900}"#)

    guard case .success(let list) = await webhooks.loadDeliveries(for: id) else {
      Issue.record("loadDeliveries failed")
      return
    }
    #expect(list.map(\.id) == ["del_42"])
    #expect(webhooks.deliveries[id]?.map(\.id) == ["del_42"])
    #expect(webhooks.deliveries["other"] == nil)

    guard case .success(let replayOut) = await webhooks.replayDelivery(triggerId: id, deliveryId: "del_42", operationId: "op-9") else {
      Issue.record("replayDelivery failed")
      return
    }
    #expect(replayOut.status == "dispatched")
    #expect(try await server.body("/api/v1/webhook-deliveries/del_42/replay") == #"{"operationId":"op-9"}"#)

    guard case .success(let deleted) = await webhooks.deleteWebhook(trigger) else {
      Issue.record("deleteWebhook failed")
      return
    }
    #expect(webhooks.deliveries[id] == nil)
    #expect(deleted.deleted == true)
    #expect(webhooks.notice == "Trigger deleted")
    #expect(try await server.body("/api/v1/webhooks/\(id)/delete") == #"{"expectedRevision":2}"#)
  }

  @Test func signedOutResponseEndsSession() async throws {
    let desk = PanelDesk()
    let server = PanelServer([
      "POST /api/v1/chats/chat-1/webhooks": [PanelFixture.signedOut]
    ])
    let webhooks = store(server, desk)
    let result = await webhooks.createWebhook(WebhookCreateInput(
      label: "Test",
      prompt: "Run",
      authMode: .standardWebhooks
    ))
    #expect(result == .dropped)
    #expect(desk.ended == true)
  }
}
