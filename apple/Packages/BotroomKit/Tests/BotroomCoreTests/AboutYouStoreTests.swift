import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct AboutYouStoreTests {
  private let address = try! BotroomAddress.parse("room.example.com")
  private let food = Entry(id: "food", text: "I’m vegetarian", category: "food", revision: 3)

  private func store(_ server: SettingsServer, current: @escaping @MainActor () -> Bool = { true },
                     signedOut: @escaping @MainActor () -> Void = {}) -> AboutYouStore {
    AboutYouStore(address: address, cookie: "fixture", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  private func server(_ pages: [[Entry]], posts: [SettingsServer.Post], holds: Bool = false) -> SettingsServer {
    SettingsServer(page: "/api/v1/about-you", pages: pages.map { Entry.page($0) }, posts: posts, holdsPosts: holds)
  }

  private func entry(_ settings: AboutYouStore, _ id: String = "food") throws -> AboutYouEntry {
    try #require(settings.value?.entries.first { $0.id == id })
  }

  @Test func addingSendsWordsCategoryAndOneActionID() async throws {
    let added = Entry(id: "new", text: "I run on Sundays", category: "interests", revision: 1)
    let server = server([[food], [added, food]], posts: [.reply(SettingsServer.ok(added.json))])
    let settings = store(server)
    await settings.refresh()
    #expect(await settings.set(.add(text: "I run on Sundays", category: "interests")))
    let request = try #require(await server.sent.first)
    #expect(request.url?.path == "/api/v1/about-you/entries" && request.value(forHTTPHeaderField: "Origin") == address.originHeader)
    let body = try #require(try JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: String])
    #expect(body["text"] == "I run on Sundays" && body["category"] == "interests" && (8...80).contains(body["actionId"]?.count ?? 0))
    #expect(settings.value?.groups.map(\.category) == ["food", "interests"])
  }

  @Test func everyEntryChangeSendsTheRevisionThePersonSaw() async throws {
    let saved = SettingsServer.Post.reply(SettingsServer.ok(food.json))
    let server = server([[food]], posts: [saved, saved, saved])
    let settings = store(server)
    await settings.refresh()
    let shown = try entry(settings)
    await settings.set(.edit(shown, text: "I’m vegan", category: "food"))
    await settings.set(.pin(shown, true))
    await settings.set(.forget(shown))
    #expect(try await server.body(0) == #"{"category":"food","expectedRevision":3,"text":"I’m vegan"}"#)
    #expect(try await server.body(1) == #"{"expectedRevision":3,"pinned":true}"#)
    #expect(try await server.body(2) == #"{"expectedRevision":3}"#)
    #expect(await server.sent.map { $0.url?.lastPathComponent } == ["update", "update", "forget"])
    #expect(settings.notice == AboutYouStore.forgotten)
  }

  @Test func aLostReplyIsReadBackAndNeverSentAgain() async throws {
    let edited = Entry(id: "food", text: "I’m vegan", category: "food", revision: 4)
    let server = server([[food], [edited]], posts: [.lost])
    let settings = store(server)
    await settings.refresh()
    #expect(await settings.set(.edit(try entry(settings), text: "I’m vegan", category: "food")))
    #expect(settings.error == nil && settings.canChange)
    #expect(await server.sent.count == 1)
  }

  @Test func aLostAddThatCannotBeReadIsSettledByTheNextReadWithoutASecondAdd() async throws {
    let added = Entry(id: "new", text: "I run on Sundays", category: "other", revision: 1)
    let server = SettingsServer(page: "/api/v1/about-you", pages: [Entry.page([food]), ScriptedTranscripts.missing, Entry.page([added, food])], posts: [.lost])
    let settings = store(server)
    await settings.refresh()
    #expect(!(await settings.set(.add(text: "I run  on Sundays", category: "other"))))
    #expect(!settings.canChange && settings.error(for: .add) != nil && settings.settledLate == nil)
    #expect(!(await settings.set(.add(text: "I run  on Sundays", category: "other"))))
    await settings.refresh()
    #expect(settings.settledLate == .add(text: "I run  on Sundays", category: "other") && settings.canChange)
    settings.acknowledgeSettled()
    #expect(settings.settledLate == nil)
    #expect(await server.sent.count == 1)
  }

  @Test func tryingALostAddAgainRepeatsItsActionID() async throws {
    let server = server([[food]], posts: [.lost, .lost])
    let settings = store(server)
    await settings.refresh()
    await settings.set(.add(text: "I run", category: "other"))
    await settings.set(.add(text: "I run", category: "other"))
    #expect(try await server.body(0) == server.body(1))
  }

  @Test func aStaleRevisionShowsTheServersWordsAndTheNewLine() async throws {
    let changed = Entry(id: "food", text: "I eat fish", category: "food", revision: 5)
    let words = "This changed since you opened it. Reopen About you and try again."
    let server = server([[food], [changed]], posts: [.reply(SettingsServer.refusal(words))])
    let settings = store(server)
    await settings.refresh()
    #expect(!(await settings.set(.edit(try entry(settings), text: "I’m vegan", category: "food"))))
    #expect(settings.error(for: .entry("food")) == words && settings.error(for: .add) == nil)
    #expect(try entry(settings).text == "I eat fish" && settings.canChange)
  }

  @Test func aRefusedForgetIsNeverReportedAsForgotten() async throws {
    let server = server([[food], []], posts: [.reply(SettingsServer.refusal("This changed since you opened it. Reopen About you and try again."))])
    let settings = store(server)
    await settings.refresh()
    #expect(!(await settings.set(.forget(try entry(settings)))))
    #expect(settings.notice == nil && settings.error != nil && settings.settledLate == nil)
  }

  @Test func theSwitchTakesTheServersAnswer() async throws {
    let server = SettingsServer(page: "/api/v1/about-you", pages: [Entry.page([food])], posts: [.reply(Entry.page([food], enabled: false))])
    let settings = store(server)
    await settings.refresh()
    #expect(settings.enabled)
    #expect(await settings.set(.enabled(false)))
    #expect(!settings.enabled)
    #expect(try await server.body(0) == #"{"enabled":false}"#)
  }

  @Test func aSignedOutReplyEndsTheSession() async {
    let server = server([[food]], posts: [.reply(SettingsServer.unauthorized)])
    var ended = false
    let settings = store(server, signedOut: { ended = true })
    await settings.refresh()
    await settings.set(.enabled(false))
    #expect(ended && settings.enabled)
  }

  @Test func aLateReplyCannotEndAnotherSignIn() async {
    let server = server([[food]], posts: [.reply(SettingsServer.unauthorized)], holds: true)
    var current = true
    var ended = false
    let settings = store(server, current: { current }, signedOut: { ended = true })
    await settings.refresh()
    let save = Task { await settings.set(.enabled(false)) }
    await server.waitForHold()
    settings.suspend()
    current = false
    await server.release()
    _ = await save.value
    #expect(!ended && !settings.canChange)
  }

  @Test func aReplyThatArrivesInTheBackgroundIsReadOnReturn() async {
    let added = Entry(id: "new", text: "I run", category: "other", revision: 1)
    let server = server([[food], [added, food]], posts: [.reply(SettingsServer.ok(added.json))], holds: true)
    let settings = store(server)
    await settings.refresh()
    let save = Task { await settings.set(.add(text: "I run", category: "other")) }
    await server.waitForHold()
    settings.suspend()
    settings.activate()
    await server.release()
    #expect(!(await save.value))
    await settings.refresh()
    while settings.busy { await Task.yield() }
    #expect(settings.settledLate == .add(text: "I run", category: "other"))
    #expect(await server.sent.count == 1)
  }

  @Test func exportReturnsTheServersMarkdown() async {
    let settings = store(server([[food]], posts: []))
    await settings.refresh()
    #expect(await settings.export() == "# About you\n")
  }

  @Test func linesSayWhereTheyCameFromInTheWebsWords() async throws {
    let london = try #require(TimeZone(identifier: "Europe/London"))
    let told = Entry(id: "told", text: "I’m vegetarian", category: "food", revision: 3, origin: "chat", botId: "butler", chatId: "chat-1", quote: "I don’t eat meat",
                     earlier: [("I like salad", 1_762_000_000_000)])
    let stray = Entry(id: "stray", text: "Odd", category: "pets", revision: 1, origin: "dream", botId: "gone")
    let settings = store(server([[told, stray, food]], posts: []))
    await settings.refresh()
    let value = try #require(settings.value)
    let first = try entry(settings, "told")
    #expect(AboutYouWords.source(first, bot: value.botName(first)) == "From ButlerBot")
    #expect(value.chat(first)?.chatId == "chat-1")
    let gb = Locale(identifier: "en_GB")
    #expect(AboutYouWords.why(first, bot: "ButlerBot", locale: gb, timeZone: london) == [
      "You told ButlerBot on 1 Nov 2025.", "You said: “I don’t eat meat”", "You changed the words on 1 Nov 2025.", "Before: “I like salad”",
    ])
    #expect(AboutYouWords.forgetWarning(first).hasPrefix("Forget removes the line “I’m vegetarian”, your words “I don’t eat meat” and 1 earlier wording. Your bots stop using it"))
    let odd = try entry(settings, "stray")
    #expect(value.botName(odd) == nil && AboutYouWords.why(odd, bot: nil, locale: gb, timeZone: london)[0].hasPrefix("A bot noticed this while dreaming"))
    #expect(value.groups.map(\.category) == ["food", "other"] && value.groups.last?.entries.map(\.id) == ["stray"])
  }
}

private struct Entry {
  var id: String
  var text: String
  var category: String
  var revision: Int
  var origin = "manual"
  var botId: String?
  var chatId: String?
  var quote: String?
  var earlier: [(String, Int)] = []

  var json: String {
    func text(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
    let before = earlier.map { #"{"text":"\#($0.0)","changedAt":\#($0.1)}"# }.joined(separator: ",")
    return #"{"id":"\#(id)","text":"\#(self.text)","category":"\#(category)","sensitive":false,"pinned":false,"origin":"\#(origin)","botId":\#(text(botId)),"chatId":\#(text(chatId)),"entryId":null,"created":1762000000000,"confirmed":1762000000000,"revision":\#(revision),"removed":false,"forgotten":false,"quote":\#(text(quote)),"earlier":[\#(before)]}"#
  }

  static func page(_ entries: [Entry], enabled: Bool = true) -> HTTPResult {
    SettingsServer.ok(#"{"enabled":\#(enabled),"name":null,"categories":["family","food","interests","other"],"sensitiveCategories":["health"],"limits":{"text":300,"quote":1000,"entries":300},"entries":[\#(entries.map(\.json).joined(separator: ","))]}"#)
  }
}
