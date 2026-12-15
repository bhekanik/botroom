import Foundation
import Testing
@testable import BotroomCore

@Suite struct CredentialCardTests {
  private func ask(_ row: [String: Any]) -> CredentialAsk? {
    guard case .credential(let ask) = GrantFixtures.parsed(row).content else { return nil }
    return ask
  }

  @Test func aNewCredentialUsesTheWebsWords() throws {
    let new = try #require(ask(GrantFixtures.credential()))
    #expect(new.title == "Council login" && new.allow == "Save to vault" && new.instruction == "Enter your own details in the fields below.")
    #expect(new.storage == "Stored encrypted in your vault, not in the chat. Only PA can use it, for council.example.org and mxr on your computer, and never sees it. Anything else asks you first.")
    #expect(new.fields.map(\.secret) == [false, true] && new.fields[1].hint == "8 characters or more" && new.stays && new.home.name == "Secrets")
    #expect(new.howTo?.link?.host() == "council.example.org" && new.howTo?.steps.count == 2)
    let grant = try #require(ask(GrantFixtures.credential(kind: "grant")))
    #expect(grant.title == "Let PA use Council login?" && grant.allow == "Let PA use this" && grant.instruction == "Choose whether to allow access to the saved details.")
    #expect(grant.storage.hasPrefix("Already in your vault, and PA could use it for council.example.org and mxr on your computer without seeing it."))
    #expect(try #require(ask(GrantFixtures.credential(changes: ["name": "firecrawl_api_key"]))).home.name == "Job search")
    for url in ["http://council.example.org", "https://you:x@council.example.org", "javascript:alert(1)"] {
      let unsafe = try #require(ask(GrantFixtures.credential(changes: ["howTo": ["url": url, "steps": ["Open it"]]])))
      #expect(unsafe.howTo?.link == nil && unsafe.howTo?.steps == ["Open it"])
    }
  }

  @Test func settledRequestsLeaveTheWebsLines() {
    func record(_ row: [String: Any]) -> CardRecordLine? { GrantFixtures.parsed(row).record(bot: "PA", zone: .gmt, locale: Locale(identifier: "en_GB")) }
    let saved = record(GrantFixtures.credential(status: "saved", changes: ["delivery": "pending"]))
    #expect(saved?.text == "Saved to your vault: Council login · 22:13" && saved?.detail == "Waiting to continue the original task." && saved?.settings == "secrets")
    #expect(record(GrantFixtures.credential(kind: "grant", status: "saved"))?.text == "You let PA use Council login · 22:13")
    #expect(record(GrantFixtures.credential(status: "cancelled"))?.text == "You cancelled the request: Council login · 22:13")
    #expect(record(GrantFixtures.credential(status: "expired"))?.text == "Request expired: Council login · 22:13")
    let oneTimeSaved = record(GrantFixtures.credential(status: "saved", changes: ["retention": "one_time"]))
    #expect(oneTimeSaved?.text == "Sent once (not saved): Council login · 22:13" && oneTimeSaved?.settings == nil)
  }

  @Test func oneTimeAndAutoFillArmedCardsUseOneTimeCopy() throws {
    let oneTime = try #require(ask(GrantFixtures.credential(changes: ["retention": "one_time", "autoFillArmed": true])))
    #expect(oneTime.oneTime && oneTime.autoFillArmed && !oneTime.stays)
    #expect(oneTime.allow == "Submit & sign in")
    #expect(oneTime.storage.hasPrefix("Used once and cleared immediately. Not saved to your vault or chat."))
    let armedSaved = try #require(ask(GrantFixtures.credential(changes: ["autoFillArmed": true])))
    #expect(!armedSaved.oneTime && armedSaved.autoFillArmed && armedSaved.stays)
    #expect(armedSaved.allow == "Save & sign in")
  }

  @Test func aRequestTheAppCannotDescribeHandsOff() {
    let rows: [[String: Any]] = [
      GrantFixtures.credential(kind: "passkey"), GrantFixtures.credential(changes: ["botId": "nobody"]), GrantFixtures.credential(changes: ["fingerprint": nil]), GrantFixtures.credential(changes: ["chatId": nil]),
      GrantFixtures.credential(changes: ["fields": [[String: Any]]()]), GrantFixtures.credential(changes: ["fields": [["name": "a", "label": "A", "secret": "yes"]]]),
      GrantFixtures.credential(changes: ["fields": [["name": "a", "label": "A", "secret": true], ["name": "a", "label": "B", "secret": true]]]),
      GrantFixtures.credential(changes: ["use": ["hosts": ["x.example.com"], "everywhere": true]]), GrantFixtures.credential(changes: ["use": nil]), GrantFixtures.credential(changes: ["retention": "one_day"]),
      GrantFixtures.credential(changes: ["label": "Safe\u{202E}label"]), GrantFixtures.credential(changes: ["howTo": ["url": "https://x.example.com", "steps": "all"]]),
    ]
    for row in rows {
      let card = GrantFixtures.parsed(row)
      guard case .handOff = card.content, card.source == .other else { Issue.record("Expected a hand-off for \(row)"); continue }
    }
  }
}

@MainActor @Suite struct SecretEntryTests {
  private var ask: CredentialAsk {
    get throws {
      guard case .credential(let ask) = GrantFixtures.parsed(GrantFixtures.credential()).content else { throw CancellationError() }
      return ask
    }
  }

  @Test func takingTheValuesClearsThem() throws {
    let entry = SecretFixtures.entry()
    entry["other"] = "never asked for"
    let values = entry.take(for: try ask)
    #expect(entry.isEmpty && values.fields == ["username": SecretFixtures.user, "password": SecretFixtures.password])
    #expect(entry.missing(try ask)?.label == "User name")
  }

  @Test func aLateGoodbyeFromAnEarlierVisitClearsNothingAndANewVisitStartsEmpty() {
    let entry = SecretEntry()
    let first = entry.open()
    entry["password"] = SecretFixtures.password
    let second = entry.open()
    #expect(entry.isEmpty)
    entry["password"] = SecretFixtures.password
    entry.close(first)
    #expect(!entry.isEmpty)
    entry.close(second)
    #expect(entry.isEmpty)
  }

  @Test func neitherTheEntryNorTheValuesPrintWhatTheyHold() throws {
    let entry = SecretFixtures.entry()
    var dumped = ""
    dump(entry, to: &dumped)
    let values = entry.take(for: try ask)
    dump(values, to: &dumped)
    for text in [dumped, "\(entry)", "\(values)", String(reflecting: entry), String(reflecting: values), String(describing: Optional(values))] {
      #expect(!text.contains(SecretFixtures.password) && !text.contains(SecretFixtures.user))
    }
  }

  @Test func aValueIsHeldToTheWebsLimit() {
    let entry = SecretEntry()
    entry["password"] = String(repeating: "a", count: 9000)
    #expect(entry["password"].count == 8192)
  }
}

@MainActor @Suite struct SecretAnswerTests {
  private let read = "GET /api/v1/workspace"
  private let path = TrustKind.credential.path

  @Test func theSecretGoesInOneRequestBodyAndNowhereElse() async throws {
    let server = ScriptedServer()
    server.on(read, GrantFixtures.reply([GrantFixtures.credential()]), GrantFixtures.reply([GrantFixtures.credential(status: "saved")]))
    server.on(path, AskFixtures.receipt(GrantFixtures.credential(status: "saved")))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, .saveSecret, secret: SecretFixtures.filled(card))
    let carrying = server.sent.filter { String(decoding: $0.httpBody ?? Data(), as: UTF8.self).contains(SecretFixtures.password) }
    let request = try #require(carrying.first)
    #expect(carrying.count == 1 && request.httpMethod == "POST" && request.url?.path == "/api/v1/credential-requests/k1/answer" && request.url?.query == nil)
    #expect(request.allHTTPHeaderFields?.values.contains { $0.contains(SecretFixtures.password) } == false)
    let body = server.json(request)
    #expect(Set(body.keys) == ["chatId", "fingerprint", "actionId", "action", "values"] && body["action"] as? String == "save")
    #expect(body["values"] as? [String: String] == ["username": SecretFixtures.user, "password": SecretFixtures.password])
    var dumped = ""
    dump(store, to: &dumped)
    dump(store.activity(for: card.id), to: &dumped)
    dump(store.cards, to: &dumped)
    #expect(!dumped.contains(SecretFixtures.password) && store.entry(for: card).isEmpty && card.draftKey == nil)
    #expect(store.pending.isEmpty)
  }

  @Test func nothingIsWrittenToDisk() async throws {
    let base = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let server = ScriptedServer()
    server.on(read, GrantFixtures.reply([GrantFixtures.credential()]))
    server.on(path, .failure(.unreachable))
    let notifications = NotificationsClient(http: server)
    let store = DecisionCardStore(chatId: "c1", profile: CardFixtures.profile, cookie: "tok", notifications: notifications,
                                  answerer: ApprovalAnswerer(client: notifications, ledger: AnswerLedger(base: base)), commands: CommandClient(http: server))
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, .saveSecret, secret: SecretFixtures.filled(card))
    #expect(!FileManager.default.fileExists(atPath: base.path))
  }

  @Test func aLostReplyThatDidNotLandAsksThePersonToTypeItAgain() async throws {
    let server = ScriptedServer()
    server.on(read, GrantFixtures.reply([GrantFixtures.credential()]))
    server.on(path, .failure(.unreachable), ScriptedServer.error(503, "unavailable"), AskFixtures.refusal("Password is too short."), AskFixtures.receipt(GrantFixtures.credential(status: "saved")))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    for words in ["That didn’t go through. Nothing was saved. Enter it again.", "That didn’t go through. Nothing was saved. Enter it again.", "Password is too short. Enter it again."] {
      await store.answer(card, .saveSecret, secret: SecretFixtures.filled(card))
      #expect(store.activity(for: card.id).notice?.text(for: card) == words && store.pending.count == 1)
    }
    let before = server.requests(path).count
    await store.answer(card, .saveSecret, secret: nil)
    await store.answer(card, .saveSecret, secret: SecretEntry().take(for: try #require(credential(card))))
    #expect(server.requests(path).count == before, "Nothing is sent until the person types it again.")
    await store.answer(card, .saveSecret, secret: SecretFixtures.filled(card))
    #expect(Set(server.requests(path).compactMap { server.json($0)["actionId"] as? String }).count == 4)
    #expect(store.activity(for: card.id).notice == nil)
  }

  @Test func aSaveRefusedBecauseAnEarlierOneLandedSaysThisOneWasNotUsed() async throws {
    let server = ScriptedServer()
    server.on(read, GrantFixtures.reply([GrantFixtures.credential()]), GrantFixtures.reply([GrantFixtures.credential(status: "saved")]))
    server.on(path, AskFixtures.refusal(TrustKind.credential.stale))
    let store = GrantFixtures.store(server)
    await store.refresh()
    let card = try #require(store.pending.first)
    await store.answer(card, .saveSecret, secret: SecretFixtures.filled(card))
    let now = try #require(store.card(card.id))
    #expect(store.activity(for: card.id).notice?.text(for: now) == "This was already answered, so your answer wasn’t used.")
  }

  @Test func cancelAndUseNeverCarryASecret() async throws {
    for (kind, answer) in [("new", CardAnswer.cancelSecret), ("grant", .cancelSecret), ("grant", .useSecret)] {
      let server = ScriptedServer()
      server.on(read, GrantFixtures.reply([GrantFixtures.credential(kind: kind)]))
      let store = GrantFixtures.store(server)
      await store.refresh()
      let card = try #require(store.pending.first)
      await store.answer(card, answer, secret: SecretFixtures.filled(card))
      #expect(server.requests(path).isEmpty, "\(kind) \(answer)")
      await store.answer(card, answer)
      #expect(server.json(try #require(server.requests(path).first))["values"] == nil)
    }
  }

  private func credential(_ card: DecisionCard) -> CredentialAsk? {
    if case .credential(let ask) = card.content { ask } else { nil }
  }
}

@Suite struct TrustNotificationTests {
  @Test func aNotificationOnlyEverAnswersAWorkersApproval() async {
    for id in ["g1", "k1", "policy-g1", "credential-k1"] {
      for decision in [ApprovalAnswer.allow, .deny] {
        let server = ScriptedServer()
        let outcome = await GrantFixtures.answerer(server).answer(approvalId: id, card: "policy-g1", decision: decision, profile: CardFixtures.profile, cookie: "tok")
        #expect(outcome == .failed && server.sent.allSatisfy { $0.httpMethod == "GET" && $0.url?.path.hasPrefix("/api/v1/approvals/") == true })
      }
    }
  }
}
