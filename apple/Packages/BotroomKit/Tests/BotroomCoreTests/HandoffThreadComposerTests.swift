import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct HandoffThreadComposerTests {
  private func make(_ fixture: ComposerFixture, thread: String?, chatId: String) -> ComposerStore {
    ComposerStore(botId: "bot-1", address: try! BotroomAddress.parse("https://botroom.example"), cookie: "c", partition: "p",
                  client: CommandClient(http: fixture.http), storageBase: fixture.base, slowAfter: .milliseconds(50), thread: thread,
                  chatId: { chatId }, openChat: { chatId }, window: { nil })
  }

  @Test func aThreadsDraftStaysApartFromTheBotsOwnConversation() {
    let fixture = ComposerFixture()
    let desk = make(fixture, thread: nil, chatId: "desk")
    let thread = make(fixture, thread: "handoff", chatId: "handoff")
    desk.draft = "For the desk"
    thread.draft = "For the hand-off"
    desk.flushDraft()
    thread.flushDraft()
    #expect(make(fixture, thread: nil, chatId: "desk").draft == "For the desk")
    #expect(make(fixture, thread: "handoff", chatId: "handoff").draft == "For the hand-off")
  }

  @Test func aSendInAThreadGoesToThatChatAndOnlyItsComposerOffersItAgain() async {
    let fixture = ComposerFixture()
    let thread = make(fixture, thread: "handoff", chatId: "handoff")
    thread.draft = "Please add the dates"
    await thread.send(working: false)
    #expect(fixture.ledger.load().map(\.target) == ["handoff"])
    #expect(fixture.ledger.load().map(\.thread) == ["handoff"])
    #expect(thread.recoverable.map(\.target) == ["handoff"])
    #expect(make(fixture, thread: nil, chatId: "desk").recoverable.isEmpty)
    #expect(make(fixture, thread: "other", chatId: "other").recoverable.isEmpty)
    #expect(make(fixture, thread: "handoff", chatId: "handoff").recoverable.map(\.text) == ["Please add the dates"])
  }

  @Test func theBotsConversationRecoversNothingThatAThreadSent() async {
    let fixture = ComposerFixture()
    var lost = PendingOperation(id: "op-thread", kind: .chatSubmit, target: "handoff",
                                body: CommandClient.submitBody(operationId: "op-thread", text: "Lost in the thread"), botId: "bot-1", thread: "handoff")
    lost.state = .unknown
    lost.lastAttemptAt = .distantPast
    try? fixture.ledger.upsert(lost)
    let desk = make(fixture, thread: nil, chatId: "desk")
    await desk.recover()
    #expect(fixture.http.count("GET operation") == 0)
    #expect(desk.outgoing.isEmpty)
    let thread = make(fixture, thread: "handoff", chatId: "handoff")
    await thread.recover()
    #expect(fixture.http.count("GET operation") == 1)
  }
}
