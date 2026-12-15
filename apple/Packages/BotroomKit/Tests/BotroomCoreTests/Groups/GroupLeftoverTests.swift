import Foundation
import Testing
@testable import BotroomCore

@Suite struct GroupMentionTests {
  private let bots = [RosterBot(id: "pa", name: "PA"), RosterBot(id: "sous", name: "Sous Chef"), RosterBot(id: "chef", name: "Chef")]

  @Test func theMenuFollowsTheWebsMatchesAndInsertsAName() throws {
    #expect(GroupMention("mail@chef", caret: "mail@chef".endIndex) == nil && GroupMention("@ chef", caret: "@ chef".endIndex) == nil)
    let all = try #require(GroupMention("Hi @", caret: "Hi @".endIndex))
    #expect(all.matches(bots).map(\.id) == ["chef", "pa", "sous"])
    let text = "Hi @che please"
    let caret = text.index(text.startIndex, offsetBy: 7)
    let some = try #require(GroupMention(text, caret: caret))
    #expect(some.matches(bots).map(\.id) == ["chef", "sous"])
    let made = some.inserted("Chef", into: text)
    #expect(made.text == "Hi @Chef please" && made.text.distance(from: made.text.startIndex, to: made.caret) == 9)
  }
}

@MainActor @Suite struct GroupReadTests {
  private let workspace = "GET /api/v1/workspace", transcript = "GET /api/v1/groups/g1/transcript", mark = "POST /api/v1/groups/g1/read"

  private func ok(_ data: String) -> ScriptedServer.Reply {
    .result(HTTPResult(status: 200, headers: [:], body: Data(#"{"data":\#(data),"meta":{"requestId":"r","contractVersion":"1"}}"#.utf8)))
  }
  private func directory(unread: Int, failed: Bool = false) -> ScriptedServer.Reply {
    let roster = failed ? #","roster":{"signal":"failure","waiting":{"label":"Chef couldn’t finish","count":1,"chatId":"c1","card":null}}"# : ""
    return ok(#"{"bots":[{"id":"chef","name":"Chef"}],"chats":[],"groups":[{"id":"g1","name":"Weekend","archived":false,"persistent":true,"revision":1,"people":[],"bots":["chef"],"preview":"","unread":\#(unread),"created":1,"lastActivity":2\#(roster)}],"viewer":{"owner":true}}"#)
  }
  private let page = #"{"group":{"id":"g1","name":"Weekend","revision":1},"items":[{"id":"m1","kind":"person","at":1,"body":"Hello","you":false,"addressed":[]}],"window":{"start":0,"total":1,"firstId":"m1","lastId":"m1","hasEarlier":false,"hasLater":false},"status":[],"queued":[],"retry":[],"readThrough":5}"#

  @Test func readingAGroupMarksItReadOnceForEachPlace() async throws {
    let server = ScriptedServer(), folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    server.on(workspace, directory(unread: 2), directory(unread: 2))
    server.on(transcript, ok(page))
    server.on(mark, RecordWorld.refused("Busy.", status: 503, code: "unavailable"), ok(#"{"group":{"id":"g1"}}"#))
    let room = RoomStore(profile: CardFixtures.profile, cookie: "tok", client: RosterClient(http: server), cache: RosterCache(base: folder), storageBase: folder,
                         groups: GroupClient(http: server), onSignedOut: {})
    await room.groups.read()
    await room.groups.markRead("g1")
    #expect(server.requests(mark).isEmpty)
    await room.groups.conversation(for: "g1")?.open()
    await room.groups.markRead("g1")
    await room.groups.markRead("g1")
    await room.groups.markRead("g1")
    #expect(server.requests(mark).count == 2)
    #expect(server.json(try #require(server.requests(mark).last))["through"] as? Int == 5)
  }

  @Test func aFailureAfterTheLastReadIsReadAgainAtTheSamePlace() async throws {
    let server = ScriptedServer(), folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    server.on(workspace, directory(unread: 1), directory(unread: 0), directory(unread: 0, failed: true), directory(unread: 0, failed: true))
    server.on(transcript, ok(page))
    server.on(mark, ok(#"{"group":{"id":"g1"}}"#))
    let room = RoomStore(profile: CardFixtures.profile, cookie: "tok", client: RosterClient(http: server), cache: RosterCache(base: folder), storageBase: folder,
                         groups: GroupClient(http: server), onSignedOut: {})
    await room.groups.read()
    await room.groups.conversation(for: "g1")?.open()
    await room.groups.markRead("g1")
    #expect(server.requests(mark).count == 1)
    await room.groups.markRead("g1")
    await room.groups.read()
    await room.groups.markRead("g1")
    #expect(server.requests(mark).count == 2)
    #expect(server.json(try #require(server.requests(mark).last))["through"] as? Int == 5)
    await room.groups.markRead("g1")
    #expect(server.requests(mark).count == 2)
  }
}
