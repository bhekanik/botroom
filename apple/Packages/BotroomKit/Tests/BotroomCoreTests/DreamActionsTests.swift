import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct DreamActionsTests {
  private let run = SettingsServer.ok(#"{"id":"run-1","requestId":"r","status":"running","created":1,"finished":null,"items":[]}"#)

  @Test func aLostStartKeepsItsRequestIdSoTheServerCanMatchIt() async throws {
    let server = SettingsServer(page: "/none", pages: [], posts: [.lost, .reply(run), .reply(run)])
    let dreams = DreamActions(ServiceFixtures.account(server))
    let lost = await dreams.startAll()
    #expect(lost.lost && lost.problem != nil)
    _ = await dreams.startAll()
    _ = await dreams.startAll()
    var ids: [String] = []
    for index in 0..<3 { ids.append(try await server.body(index)) }
    #expect(ids[0] == ids[1] && ids[1] != ids[2], "The press after a lost reply repeats the request; the one after a reply starts fresh.")
    #expect(await server.sent.allSatisfy { $0.url?.path == "/api/v1/dream-all" })
  }

  @Test func aReplayThatFindsAFinishedRunStartsAFreshOne() async throws {
    let finished = SettingsServer.ok(#"{"id":"run-1","requestId":"r","status":"done","created":1,"finished":2,"items":[]}"#)
    let server = SettingsServer(page: "/none", pages: [], posts: [.lost, .reply(finished), .reply(run)])
    let dreams = DreamActions(ServiceFixtures.account(server))
    _ = await dreams.startAll()
    let outcome = await dreams.startAll()
    #expect(outcome.problem == nil && !outcome.lost)
    let ids = [try await server.body(0), try await server.body(1), try await server.body(2)]
    #expect(ids[0] == ids[1] && ids[1] != ids[2], "The old run finished, so the press starts a new one with a new request ID.")
  }

  @Test func aReadBackThatShowsTheRunLetsTheNextPressStartFresh() async throws {
    let server = SettingsServer(page: "/none", pages: [], posts: [.lost, .reply(run)])
    let dreams = DreamActions(ServiceFixtures.account(server))
    _ = await dreams.startAll()
    dreams.confirmAllStarted()
    _ = await dreams.startAll()
    let first = try await server.body(0), second = try await server.body(1)
    #expect(first != second)
  }

  @Test func aPressWhileDreamingIsBusyIsRefused() async {
    let server = SettingsServer(page: "/none", pages: [], posts: [.reply(run)], holdsPosts: true)
    let dreams = DreamActions(ServiceFixtures.account(server))
    let first = Task { await dreams.startAll() }
    await server.waitForHold()
    let second = await dreams.startAll()
    await server.release()
    _ = await first.value
    #expect(second.problem == DreamActions.busyNow, "A press that sends nothing must not claim the bot is dreaming.")
    #expect(await server.sent.count == 1)
  }

  @Test func stopAndRefusalUseTheServersWords() async {
    let server = SettingsServer(page: "/none", pages: [], posts: [.reply(SettingsServer.refusal("That run already finished.", status: 409))])
    let dreams = DreamActions(ServiceFixtures.account(server))
    let outcome = await dreams.stopAll(runId: "run-1")
    #expect(outcome.problem == "That run already finished." && !outcome.lost)
    #expect(await server.sent.first?.url?.path == "/api/v1/dream-all/runs/run-1/stop")
  }
}
