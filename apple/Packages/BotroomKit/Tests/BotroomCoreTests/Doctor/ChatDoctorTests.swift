import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct ChatDoctorTests {
  private func doctor(_ status: String, reason: String? = nil, nextAt: Double? = nil, actionId: String? = nil) -> ChatDoctor {
    ChatDoctor(status: status, attempts: 2, maxAttempts: 3, nextAt: nextAt, reason: reason, actionId: actionId)
  }

  @Test func theLineUsesTheWebsWords() {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let soon = (now.timeIntervalSince1970 + 600) * 1000
    #expect(doctor("waiting", nextAt: soon).line(zone: "UTC", now: now) == "Botroom will try again at \(DoctorWords.time(soon, zone: "UTC"))")
    #expect(doctor("waiting").line(zone: "UTC", now: now) == nil)
    #expect(doctor("retrying").line(zone: "UTC", now: now) == "Botroom is trying again (2 of 3)")
    #expect(doctor("gave_up", reason: "exhausted").line(zone: "UTC", now: now) == "Botroom tried 2 times.")
    #expect(doctor("gave_up", reason: "limit").line(zone: "UTC", now: now) == "Botroom stopped retrying: a used-up limit or credit won’t clear by trying again.")
    #expect(doctor("not_retried", reason: "tools").line(zone: "UTC", now: now) == "Botroom didn’t retry: this reply had already started using tools.")
    #expect(doctor("not_retried", reason: "brand_new").line(zone: "UTC", now: now) == "Botroom didn’t retry: it could not continue.")
    #expect(doctor("healed").line(zone: "UTC", now: now) == nil)
    #expect(doctor("waiting", nextAt: soon, actionId: "a1").skippable && !doctor("retrying", actionId: "a1").skippable && !doctor("waiting", nextAt: soon).skippable)
  }

  private func skip(_ post: SettingsServer.Post, readBack: DoctorStore.ChatDoctorRead) async -> (DoctorStore, SettingsServer) {
    let server = SettingsServer(page: "/none", pages: [], posts: [post])
    let store = DoctorStore(ServiceFixtures.account(server))
    await store.skip(chatId: "chat 1", actionId: "a1") { readBack }
    return (store, server)
  }

  @Test func dontRetrySendsTheActionAndClearsOnSuccess() async throws {
    let (store, server) = await skip(.reply(SettingsServer.ok(#"{"skipped":true}"#)), readBack: .read(nil))
    #expect(await server.sent.first?.url?.path(percentEncoded: true) == "/api/v1/chats/chat%201/doctor/skip")
    #expect(try await server.body(0) == #"{"actionId":"a1"}"#)
    #expect(store.skips["chat 1"] == nil)
  }

  @Test func aRefusalKeepsTheServersWords() async {
    let (store, _) = await skip(.reply(SettingsServer.refusal("Only the workspace owner can do that.", status: 403)), readBack: .read(doctor("waiting", actionId: "a1")))
    #expect(store.skips["chat 1"]?.problem == "Only the workspace owner can do that.")
  }

  @Test func aLostReplyIsReadBack() async {
    let (landed, _) = await skip(.lost, readBack: .read(nil))
    #expect(landed.skips["chat 1"] == nil)
    let (waiting, _) = await skip(.lost, readBack: .read(doctor("waiting", actionId: "a1")))
    #expect(waiting.skips["chat 1"]?.problem != nil && waiting.skips["chat 1"]?.pending == false)
    let (unread, _) = await skip(.lost, readBack: .failed)
    #expect(unread.skips["chat 1"]?.problem != nil)
  }
}
