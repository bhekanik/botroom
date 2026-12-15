import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct TimezonePreferenceTests {
  private let address = try! BotroomAddress.parse("room.example.com")

  private func store(_ server: NerdServer, current: @escaping @MainActor () -> Bool = { true },
                     signedOut: @escaping @MainActor () -> Void = {}) -> TimezoneStore {
    TimezoneStore(address: address, cookie: "fixture", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  @Test func aChoiceIsSavedOnceAndConfirmedByTheServer() async throws {
    let server = NerdServer([state("Europe/London"), saved("Africa/Johannesburg")])
    let settings = store(server)
    var confirmed = 0
    settings.didConfirm = { confirmed += 1 }
    await settings.refresh()
    #expect(settings.value == "Europe/London" && settings.canChange)
    await settings.set("Africa/Johannesburg")
    #expect(settings.value == "Africa/Johannesburg" && settings.error == nil && confirmed == 1)
    let request = try #require(await server.requests.last)
    #expect(request.url?.path == "/api/v1/settings/timezone" && request.httpMethod == "POST")
    #expect(request.value(forHTTPHeaderField: "Origin") == address.originHeader)
    let data = try #require(request.httpBody)
    let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: String])
    #expect(body == ["timezone": "Africa/Johannesburg"])
  }

  @Test func theDeviceSendsItsTimezoneOnceAndAgainWhenItMoves() async throws {
    let suite = "timezone-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let member = HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[],"viewer":{"owner":false},"settings":{"timezone":"Africa/Johannesburg"}}}"#.utf8))
    let server = NerdServer([member, state("Africa/Johannesburg"), saved("Europe/London"), saved("Asia/Tokyo"), state("Asia/Tokyo"), saved("America/New_York")])
    let posts = { await server.requests.filter { $0.httpMethod == "POST" }.count }

    await store(server).followDevice("Europe/London", defaults: defaults)
    #expect(await posts() == 0)

    let settings = store(server)
    await settings.followDevice("Europe/London", defaults: defaults)
    #expect(settings.value == "Europe/London")

    await settings.set("Asia/Tokyo")
    await settings.followDevice("Europe/London", defaults: defaults)
    #expect(settings.value == "Asia/Tokyo")

    await settings.followDevice("America/New_York", defaults: defaults)
    #expect(settings.value == "America/New_York")
    #expect(await posts() == 3)
  }

  @Test func anAcceptedSaveWithALostResponseReadsBackWithoutReplaying() async {
    let server = NerdServer([state("Europe/London"), ScriptedTranscripts.missing, state("Asia/Tokyo")])
    let settings = store(server)
    await settings.refresh()
    await settings.set("Asia/Tokyo")
    #expect(settings.value == "Asia/Tokyo" && settings.error == nil && settings.canChange)
    #expect(await server.requests.map { $0.httpMethod ?? "GET" } == ["GET", "POST", "GET"])
  }

  @Test func anUnconfirmedSaveKeepsTheOldValueAndStopsChanges() async {
    let server = NerdServer([state("Europe/London")])
    let settings = store(server)
    await settings.refresh()
    await settings.set("Asia/Tokyo")
    #expect(settings.value == "Europe/London" && settings.selected == "Europe/London")
    #expect(!settings.canChange && settings.error != nil)
    await settings.set("Asia/Dubai")
    #expect(await server.requests.filter { $0.httpMethod == "POST" }.count == 1)
  }

  @Test func aRefusedSaveShowsTheServersReason() async {
    let refusal = HTTPResult(status: 403, headers: [:], body: Data(#"{"error":{"code":"forbidden","message":"Only the owner can change this.","retryable":false,"requestId":"fixture"}}"#.utf8))
    let server = NerdServer([state("Europe/London"), refusal, state("Europe/London")])
    let settings = store(server)
    await settings.refresh()
    await settings.set("Asia/Tokyo")
    #expect(settings.value == "Europe/London" && settings.error == "Only the owner can change this." && settings.canChange)
  }

  @Test func aLateUnauthorizedReplyCannotEndAnotherSignIn() async {
    let unauthorized = HTTPResult(status: 401, headers: [:], body: Data(#"{"error":{"code":"auth_required","message":"Sign in again."}}"#.utf8))
    let server = NerdServer([unauthorized], holdAt: 1)
    var current = true
    var ended = false
    let settings = store(server, current: { current }, signedOut: { ended = true })
    let read = Task { await settings.refresh() }
    await server.waitForHold()
    settings.suspend()
    current = false
    await server.release()
    await read.value
    #expect(!ended && settings.value == nil && !settings.canChange)
  }

  private func workspace(_ timezone: String, _ rows: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[{"id":"butler","name":"ButlerBot"}],"chats":[],"models":[],"settings":{"timezone":"\#(timezone)"},"preferenceAudit":[\#(rows)]},"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8))
  }
  private func row(_ id: Int, _ before: String, _ after: String, actor: String = "bot") -> String {
    #"{"id":\#(id),"setting":"timezone","actor":"\#(actor)","beforeValue":"\"\#(before)\"","afterValue":"\"\#(after)\"","created":1794500100000}"#
  }
  private let refusal = HTTPResult(status: 400, headers: [:], body: Data(#"{"error":{"code":"invalid_input","message":"This preference changed. Inspect again before undoing.","retryable":false,"requestId":"fixture"}}"#.utf8))
  private let done = HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"setting":"timezone","before":null,"after":null},"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8))

  @Test func theLastChangeIsUndoneWithItsRevision() async throws {
    let first = row(5, "Europe/London", "Asia/Tokyo")
    let server = NerdServer([workspace("Asia/Tokyo", first), done, workspace("Europe/London", row(6, "Asia/Tokyo", "Europe/London", actor: "undo") + "," + first)])
    let settings = store(server)
    await settings.refresh()
    let change = try #require(settings.lastChange)
    #expect(settings.lastChangeWords(change, locale: Locale(identifier: "en_GB")).hasPrefix("Changed from Europe/London · ") && settings.lastChangeWords(change).hasSuffix(" by the bot"))
    #expect(settings.canUndo)
    await settings.undo()
    let sent = try #require(await server.requests.first { $0.httpMethod == "POST" })
    let data = try #require(sent.httpBody)
    let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(sent.url?.path == "/api/v1/preferences/undo" && body["botId"] as? String == "butler" && body["id"] as? Int == 5 && body["expectedRevision"] as? Int == 5)
    #expect(settings.value == "Europe/London" && settings.undoProblem == nil)
    let back = try #require(settings.lastChange)
    #expect(settings.lastChangeWords(back).hasPrefix("Changed back from Asia/Tokyo · "))
  }

  @Test func aLostUndoIsReadBackAndARefusedOneKeepsItsWords() async {
    let first = row(5, "Europe/London", "Asia/Tokyo")
    let undone = workspace("Europe/London", row(6, "Asia/Tokyo", "Europe/London", actor: "undo") + "," + first)
    let server = NerdServer([workspace("Asia/Tokyo", first), ScriptedTranscripts.missing, undone, undone])
    let settings = store(server)
    await settings.refresh()
    await settings.undo()
    #expect(settings.value == "Europe/London" && settings.undoProblem == nil)
    #expect(await server.requests.filter { $0.httpMethod == "POST" }.count == 1)
    let other = NerdServer([workspace("Asia/Tokyo", first), refusal, workspace("Asia/Dubai", row(7, "Asia/Tokyo", "Asia/Dubai", actor: "human") + "," + first)])
    let second = store(other)
    await second.refresh()
    await second.undo()
    #expect(second.undoProblem == "This preference changed. Inspect again before undoing." && second.value == "Asia/Dubai")
  }

  @Test func aLaterChangeOffersNoUndoOfTheEarlierOne() async throws {
    let settings = store(NerdServer([workspace("Asia/Tokyo", row(8, "Asia/Tokyo", "Asia/Tokyo") + "," + row(5, "Europe/London", "Asia/Tokyo"))]))
    await settings.refresh()
    #expect(settings.lastChange?.id == 5 && !settings.offersUndo && !settings.canUndo)
  }

  @Test func optionsKeepTheSavedZoneAndFindPlacesWithSpaces() {
    let options = TimezoneOption.all(including: "Mars/Base_One", device: "Africa/Johannesburg")
    #expect(options.contains { $0.id == "Mars/Base_One" } && options.contains { $0.id == "UTC" })
    #expect(Set(options.map(\.id)).count == options.count)
    #expect(options.filter { $0.matches("new york") }.map(\.id).contains("America/New_York"))
  }

  private func state(_ timezone: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"bots":[],"chats":[],"settings":{"timezone":"\#(timezone)"}},"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8))
  }

  private func saved(_ timezone: String) -> HTTPResult {
    HTTPResult(status: 200, headers: [:], body: Data(#"{"data":{"timezone":"\#(timezone)","setting":"timezone","before":"Europe/London","after":"\#(timezone)","revision":1,"auditId":1},"meta":{"requestId":"fixture","contractVersion":"1"}}"#.utf8))
  }
}
