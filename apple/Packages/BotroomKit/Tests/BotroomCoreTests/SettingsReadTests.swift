import Foundation
import Testing
@testable import BotroomCore

@MainActor
@Suite struct SettingsReadTests {
  private func room(page: String, empty: String) throws -> RoomStore {
    let server = SettingsServer(page: page, pages: [
      SettingsServer.refusal("Unavailable", status: 503),
      SettingsServer.ok(empty),
    ])
    let profile = ConnectionProfile(address: try BotroomAddress.parse("botroom.example.com"), account: Account(id: "u", name: "BK", email: "bk@example.com"))
    return RoomStore(profile: profile, cookie: "c", client: RosterClient(http: server),
                     cache: RosterCache(base: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))) {}
  }

  @Test func failedReadsAreDistinctFromEmptyLists() async throws {
    let people = try room(page: "/api/v1/people", empty: #"{"people":[]}"#)
    #expect(await people.loadPeople() == nil)
    #expect(await people.loadPeople()?.isEmpty == true)

    let calls = try room(page: "/api/v1/phone/calls", empty: #"{"calls":[]}"#)
    #expect(await calls.loadOutboundCalls() == nil)
    #expect(await calls.loadOutboundCalls()?.isEmpty == true)

    let numbers = try room(page: "/api/v1/phone/numbers", empty: #"{"numbers":[]}"#)
    #expect(await numbers.loadOutboundPhoneNumbers() == nil)
    #expect(await numbers.loadOutboundPhoneNumbers()?.isEmpty == true)
  }

  @Test func peopleWritesKeepValidationAdviceAndHideServerFailures() async throws {
    let server = SettingsServer(page: "/api/v1/people", pages: [], posts: [
      .reply(SettingsServer.refusal("Limit notes to 2000 characters.")),
      .reply(SettingsServer.refusal("Remove an alias first.")),
      .reply(SettingsServer.refusal("Database detail", status: 500)),
      .reply(SettingsServer.ok(#"""
      {"created":false,"person":{"id":"a9ee8ea9-5372-4ef0-8893-b75f912dab37","displayName":"Ana","aliases":[],"relationship":"",
      "notes":"","origin":"user","mentionCount":1,"firstMentionedAt":1,"lastMentionedAt":1,"updatedAt":1}}
      """#)),
    ])
    let people = PeopleClient(http: server)
    let address = try BotroomAddress.parse("botroom.example.com")
    let save = await people.upsert(displayName: "Ana", notes: String(repeating: "A", count: 2001), at: address, cookie: "c")
    #expect(save == .refused("Limit notes to 2000 characters."))
    let merge = await people.merge(sourceId: "a", targetId: "b", at: address, cookie: "c")
    #expect(merge == .refused("Remove an alias first."))
    let failed = await people.upsert(displayName: "Ana", at: address, cookie: "c")
    #expect(failed == .refused("Couldn’t confirm the change. Check People before trying again."))
    let saved = await people.upsert(displayName: "Ana", at: address, cookie: "c")
    #expect(saved == .done)
  }
}
