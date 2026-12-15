import Foundation
import Testing
@testable import BotroomCore

@Suite struct DecisionCardParsingTests {
  @Test func aGmailSendBecomesASendCardWithItsMessageAndSources() throws {
    let card = CardFixtures.card(CardFixtures.send())
    guard case .send(let ask) = card.content else { Issue.record("Expected a send card"); return }
    #expect(ask.to == ["sam@example.com"])
    #expect(ask.from == "alex@mail.example")
    #expect(ask.subject == "Invoice 1042")
    #expect(ask.crossing == "send to sam@example.com")
    #expect(ask.read == ["Gmail", "Gmail"])
    #expect(card.intent == "Send the invoice to Sam")
    #expect(card.id == "policy-p1")
    #expect(card.isPending && ask.isReviewable)
  }

  @Test func aShellCommandCarriesItsGrantOfferWithOnlyTheExpiriesItAllows() throws {
    guard case .command(let command) = CardFixtures.card(CardFixtures.shell()).content else { Issue.record("Expected a command card"); return }
    #expect(command.offer?.crossing == "read from api.example.com")
    #expect(command.offer?.expiries == [.days30, .days90, .untilRevoked])
    #expect(command.folder == "~/code/invoices")
    #expect(command.computer == "Workbox")
    #expect(command.ownsComputer)
  }

  @Test func anIncompleteDraftCannotBeApprovedHere() {
    var row = CardFixtures.send()
    var payload = row["payload"] as! [String: Any]
    payload["args"] = ["from": "alex@mail.example", "to": [String](), "subject": "x", "body": "y"]
    row["payload"] = payload
    guard case .send(let ask) = CardFixtures.card(row).content else { Issue.record("Expected a send card"); return }
    #expect(ask.isReviewable == false)
  }

  @Test func wrongTypedValuesFromAnAgentNeverCrashOrBecomeButtons() throws {
    let hostile: [String: Any] = ["id": "p8", "chatId": "c1", "created": "yesterday", "deadline": [1], "fingerprint": "f", "revision": "3", "status": "pending",
                                  "payload": ["kind": "tool", "tool": "gmail_send", "review": ["write": true], "intent": ["x": 1], "labels": "private",
                                              "args": ["from": 5, "to": ["constructor": "x"], "subject": ["a"], "body": NSNull()]]]
    let card = CardFixtures.card(hostile)
    guard case .send(let ask) = card.content else { Issue.record("Expected a send card"); return }
    #expect(ask.isReviewable == false)
    #expect(card.created == nil && card.revision == 0 && card.intent == nil)

    var badOffer = hostile
    var payload = badOffer["payload"] as! [String: Any]
    payload["capabilityOffer"] = ["sink": 1, "scope": "all"]
    badOffer["payload"] = payload
    guard case .handOff = CardFixtures.card(badOffer).content else { Issue.record("Expected invalid gmail_send offer to hand off"); return }
  }

  @Test func everyOtherKindHandsOffToTheWeb() throws {
    let row: [String: Any] = ["id": "p9", "chatId": "c1", "created": 1, "fingerprint": "f", "revision": 1, "status": "pending", "payload": ["kind": "narrowing"]]
    let set = try #require(DecisionCardSet.decode(CardFixtures.workspace(policy: [row], extra: ["credentialRequests": [["id": "k1", "chatId": "c1", "status": "pending", "created": 2]]])))
    #expect(set.cards.map(\.id) == ["policy-p9", "credential-k1"])
    #expect(set.cards.allSatisfy { if case .handOff = $0.content { true } else { false } })
  }

  @Test func aCardOnAComputerTheViewerDoesNotOwnShowsNoButtons() throws {
    var row = CardFixtures.shell()
    var payload = row["payload"] as! [String: Any]
    payload["computer"] = ["id": "w9", "name": "Elsewhere"]
    payload["input"] = ["kind": "shell", "command": "ls", "workerId": "w9"]
    row["payload"] = payload
    guard case .command(let command) = CardFixtures.card(row).content else { Issue.record("Expected a command card"); return }
    #expect(command.ownsComputer == false)
  }

  @Test func aNativeApprovalReadsItsCommandAndItsHeldStateHandsOff() throws {
    let approval: [String: Any] = ["id": "a1", "jobId": "j", "fingerprint": "fa", "status": "pending", "updated": 7, "created": 5, "workerId": "w1", "released": false,
                                   "payload": ["deadline": 9, "details": ["command": "git push", "reason": "pushes code"]],
                                   "review": ["decision": "ask", "reason": "it pushes", "flagged": ["network"], "level": "high", "command": "git push"]]
    let card = CardFixtures.card(approval, approvals: true)
    guard case .command(let command) = card.content else { Issue.record("Expected a command card"); return }
    #expect(command.command == "git push")
    #expect(card.source == .approval && card.revision == 7 && card.id == "approval-a1")
    #expect(card.intent == "pushes code")
    var held = approval
    held["checkError"] = "native_check_failed"
    guard case .handOff = CardFixtures.card(held, approvals: true).content else { Issue.record("A held check hands off"); return }
  }
}

@Suite struct CardRecordTests {
  let zone = TimeZone(identifier: "UTC")!

  @Test func aOneTimeShellAllowLeavesNothingAndSettledGmailUsesPlainVerbs() throws {
    #expect(CardFixtures.card(CardFixtures.shell(status: "approved", offer: false)).record(bot: "DevBot", zone: zone) == nil)
    let approved = try #require(CardFixtures.card(CardFixtures.send(status: "approved")).record(bot: "ButlerBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(approved.text == "Approved to send: Invoice 1042 · 22:13" && approved.symbol == .granted && approved.detail == nil)
    let sent = try #require(CardFixtures.card(CardFixtures.send(status: "approved", outcome: "done")).record(bot: "ButlerBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(sent.text == "Sent: Invoice 1042 · 22:13" && sent.symbol == .granted && sent.detail == nil)
  }

  @Test func aLastingGrantTracksLivenessRevocationAndSafetyLink() throws {
    let card = CardFixtures.card(CardFixtures.shell(status: "approved", granted: true, capabilityIds: ["cap-1", "cap-2"]))
    let record = try #require(card.record(bot: "DevBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(record.text == "You gave DevBot access to read from api.example.com for 30 days")
    #expect(record.undoCapabilityIds == ["cap-1", "cap-2"] && record.settings == CardRecordLine.safety)

    var staleRow = CardFixtures.shell(status: "approved", granted: true, capabilityIds: ["cap-1"])
    var stalePayload = staleRow["payload"] as! [String: Any]
    stalePayload["live"] = false
    staleRow["payload"] = stalePayload
    let staleRecord = try #require(CardFixtures.card(staleRow).record(bot: "DevBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(staleRecord.undoCapabilityIds.isEmpty && staleRecord.settings == CardRecordLine.safety)

    var revokedRow = staleRow
    var revokedPayload = revokedRow["payload"] as! [String: Any]
    revokedPayload["revoked"] = true
    revokedRow["payload"] = revokedPayload
    let revokedRecord = try #require(CardFixtures.card(revokedRow).record(bot: "DevBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(revokedRecord.text == "DevBot can no longer read from api.example.com. You undid it.")
    #expect(revokedRecord.symbol == .denied && revokedRecord.undoCapabilityIds.isEmpty)

    var blockedRow = CardFixtures.shell(status: "denied")
    var blockedPayload = blockedRow["payload"] as! [String: Any]
    blockedPayload["blocked"] = ["crossing": "send to external.example"]
    blockedRow["payload"] = blockedPayload
    let blockedRecord = try #require(CardFixtures.card(blockedRow).record(bot: "DevBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(blockedRecord.text == "Blocked by your rule: send to external.example" && blockedRecord.settings == CardRecordLine.safety)
  }

  @Test func aGmailGrantCarriesItsOfferUndoAndSafetyLink() throws {
    var row = CardFixtures.send(status: "pending")
    var payload = row["payload"] as! [String: Any]
    payload["botId"] = "pa"
    payload["capabilityOffer"] = ["sink": "net.send", "scope": ["recipients": ["sam@example.com"]], "dataClass": "private", "expiries": ["30d"], "expiry": "30d"]
    row["payload"] = payload
    let pendingSet = try #require(DecisionCardSet.decode(CardFixtures.workspace(policy: [row], extra: [
      "bots": [["id": "pa", "name": "PA", "access": ["mine": true]]],
      "chats": [["id": "c1", "botId": "pa"]],
    ])))
    let pending = try #require(pendingSet.cards.first)
    #expect(pending.grantOffer?.offer.recipients == ["sam@example.com"])
    #expect(!pending.isOwnerOnlyBlocked)

    let sharedSet = try #require(DecisionCardSet.decode(CardFixtures.workspace(policy: [row], extra: [
      "bots": [["id": "pa", "name": "PA", "access": ["mine": false]]],
      "chats": [["id": "c1", "botId": "pa"]],
    ])))
    let shared = try #require(sharedSet.cards.first)
    #expect(shared.grantOffer == nil && shared.isOwnerOnlyBlocked)

    row["status"] = "approved"
    payload["granted"] = true
    payload["grantedExpiresAt"] = 1_700_000_000_000 + 30 * 86_400_000
    payload["capabilityIds"] = ["cap-mail"]
    payload["live"] = true
    row["payload"] = payload
    let settled = CardFixtures.card(row)
    let record = try #require(settled.record(bot: "PA", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(record.text == "You gave PA access to send to sam@example.com for 30 days")
    #expect(record.undoCapabilityIds == ["cap-mail"] && record.settings == CardRecordLine.safety)
  }

  @Test func aDenialAndAnExpiryLeaveOnePlainLineWithTheirTime() throws {
    let denied = try #require(CardFixtures.card(CardFixtures.send(status: "denied")).record(bot: "ButlerBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(denied.text == "Not sent: Invoice 1042 · 22:13")
    #expect(!denied.hasUndo)
    let expired = try #require(CardFixtures.card(CardFixtures.shell(status: "expired")).record(bot: "DevBot", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(expired.text.hasPrefix("Timed out, not run · "))
  }

  @Test func aSendThatMayNotHaveGoneThroughSaysSo() throws {
    let card = CardFixtures.card(CardFixtures.send(status: "approved", outcome: "needs_review"))
    let record = try #require(card.record(bot: "B", zone: zone, locale: Locale(identifier: "en_GB")))
    #expect(record.text == "Approved to send: Invoice 1042 · 22:13")
    #expect(record.detail?.hasPrefix("Botroom sent this but didn’t hear back") == true)
    #expect(record.symbol == .timedOut)
  }

  @Test func ownerOnlyToolsBlockNonOwnersEvenWhenNotGrantOnly() {
    let sharedBot = TrustBot(id: "b1", name: "Planner", mine: false)
    let ownBot = TrustBot(id: "b1", name: "Planner", mine: true)
    func toolCard(_ tool: String, bot: TrustBot?, grantOnly: Bool = false, isWrite: Bool = false) -> DecisionCard {
      DecisionCard(id: "policy-\(tool)", source: .policy, rawId: tool, chatId: "c1", created: nil, deadline: nil, fingerprint: "f", revision: 1,
                   status: .pending, intent: nil,
                   content: .tool(ToolAsk(tool: tool, words: nil, destination: nil, title: nil, arguments: "", reason: "", offer: nil, granted: nil,
                                          grantOnly: grantOnly, outcome: nil, read: [], privateData: true, grantWords: nil, bot: bot, isConnectionWrite: isWrite)))
    }
    for name in ["public_research", "gmail_send", "google_calendar_create_event", "google_sheets_update", "google_docs_create", "github_create_issue", "github_create_pull_request"] {
      #expect(toolCard(name, bot: sharedBot).isOwnerOnlyBlocked)
      #expect(!toolCard(name, bot: ownBot).isOwnerOnlyBlocked)
    }
    #expect(toolCard("future_connector_write", bot: sharedBot, isWrite: true).isOwnerOnlyBlocked)
    #expect(!toolCard("web_read", bot: sharedBot).isOwnerOnlyBlocked)
    #expect(toolCard("web_read", bot: sharedBot, grantOnly: true).isOwnerOnlyBlocked)
  }

  @Test func scheduleAndWatchPanelLinksSupportFallbackBotId() throws {
    let address = try BotroomAddress.parse("https://botroom.example")
    let link = CardRecordLine.PanelLink(tab: "work", label: "Open Work")
    #expect(link.url(at: address) == nil)
    #expect(link.url(at: address, fallbackBotId: "bot-1")?.absoluteString == "https://botroom.example/b/bot-1?panel=work")
    let explicit = CardRecordLine.PanelLink(botId: "bot-2", tab: "details", label: "Open Bot")
    #expect(explicit.url(at: address, fallbackBotId: "bot-1")?.absoluteString == "https://botroom.example/b/bot-2?panel=details")
  }
}

@Suite struct SendDraftTests {
  let ask = SendAsk(from: "a@x.example", to: ["sam@example.com"], cc: [], bcc: [], subject: "Invoice", body: "Hello", read: [], outcome: nil)

  @Test func anUntouchedDraftIsNotAnEditAndAChangedOneCarriesTheWholeMessage() {
    var draft = SendDraft(ask)
    #expect(draft.check(against: ask).changed == false)
    draft.body = "Hello Sam"
    draft.cc = "lee@example.com"
    let check = draft.check(against: ask)
    #expect(check.changed && check.canSend)
    #expect(check.edit == EmailEdit(to: ["sam@example.com"], cc: ["lee@example.com"], bcc: nil, subject: "Invoice", body: "Hello Sam"))
  }

  @Test func badAddressesDisplayNamesAndEmptyFieldsAreRefused() {
    var draft = SendDraft(ask)
    draft.to = "Sam <sam@example.com>"
    draft.subject = " padded "
    draft.body = ""
    let errors = draft.check(against: ask).errors
    #expect(errors[.to] == "Use email addresses without display names.")
    #expect(errors[.subject] != nil)
    #expect(errors[.body] == "Write a message.")
    draft.to = "not-an-address"
    #expect(draft.check(against: ask).errors[.to]?.hasPrefix("This is not an email address") == true)
    draft.to = (0..<21).map { "p\($0)@example.com" }.joined(separator: ", ")
    #expect(draft.check(against: ask).errors[.to] == "Use up to 20 recipients.")
  }
}

@Suite struct CardRowPlacementTests {
  @Test func aCardSitsBetweenTheMessagesItFellBetween() {
    func message(_ id: String, _ seconds: Double) -> TranscriptMessage {
      TranscriptMessage(id: id, entryId: id, speaker: .bot, text: id, date: Date(timeIntervalSince1970: seconds))
    }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    let rows = TranscriptRow.rows([message("a", 100), message("b", 300)], calendar: calendar,
                                  cards: [CardSlot(id: "late", at: nil), CardSlot(id: "mid", at: Date(timeIntervalSince1970: 200)), CardSlot(id: "after", at: Date(timeIntervalSince1970: 400))])
    #expect(rows.map(\.id).filter { !$0.hasPrefix("day-") } == ["a", "card-mid", "b", "card-after", "card-late"])
  }
}
