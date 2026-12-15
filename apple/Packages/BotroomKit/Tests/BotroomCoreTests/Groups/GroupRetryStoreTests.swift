import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct GroupRetryStoreTests {
  private func start(_ desk: GroupDesk) async throws -> (GroupConversationStore, GroupRetryStore, GroupConversation.Retry) {
    await desk.rooms.read()
    let conversation = try #require(desk.rooms.conversation(for: "g1"))
    await conversation.open()
    return (conversation, desk.rooms.retries(for: "g1"), try #require(conversation.conversation?.retry.first))
  }

  @Test func retryNamesTheBotAndAModelAndCannotBePressedTwice() async throws {
    let desk = GroupDesk()
    let (conversation, retries, retry) = try await start(desk)
    #expect(conversation.conversation?.items.last?.windowed == true)
    #expect(conversation.conversation?.items.last?.waitingOn == ["Naledi"])
    await retries.retry(retry, model: ModelRef(provider: "anthropic", model: "two"))
    let body = try JSONSerialization.jsonObject(with: #require(await desk.world.body("/retry"))) as? [String: Any]
    #expect(body?["botId"] as? String == "chef")
    #expect(body?["model"] as? [String: String] == ["provider": "anthropic", "id": "two"])
    #expect(conversation.conversation?.retry.isEmpty == true)
    await retries.retry(retry)
    #expect(await desk.world.postCount("/retry") == 1)
  }

  @Test func aLostRetryIsReadBackAndNotSentAgain() async throws {
    let desk = GroupDesk()
    let (conversation, retries, retry) = try await start(desk)
    await desk.world.next(.landAndLose)
    await retries.retry(retry)
    #expect(retries.problem(for: retry.runId) == nil)
    #expect(retries.canRetry(retry) == false)
    #expect(conversation.conversation?.retry.isEmpty == true)
    #expect(await desk.world.postCount("/retry") == 1)
  }

  @Test func anUnreadRetryReadsBeforeItSendsAndKeepsItsIdentity() async throws {
    let desk = GroupDesk()
    let (_, retries, retry) = try await start(desk)
    await desk.world.next(.lose)
    await desk.world.setReadsFail(true)
    await retries.retry(retry)
    #expect(retries.problem(for: retry.runId) == "Could not confirm whether this reply was retried. Retry checks first.")
    await retries.retry(retry)
    #expect(await desk.world.postCount("/retry") == 1)
    await desk.world.setReadsFail(false)
    await retries.retry(retry)
    let ids = await desk.world.operationIds("/retry")
    #expect(ids.count == 2 && Set(ids).count == 1)
    #expect(retries.problem(for: retry.runId) == nil)
  }

  @Test func aRetryThatLandedWhileUnreadIsNotSentAgain() async throws {
    let desk = GroupDesk()
    let (_, retries, retry) = try await start(desk)
    await desk.world.next(.landAndLose)
    await desk.world.setReadsFail(true)
    await retries.retry(retry)
    await desk.world.setReadsFail(false)
    await retries.retry(retry)
    #expect(await desk.world.postCount("/retry") == 1)
    #expect(retries.canRetry(retry) == false)
  }

  @Test func aRefusedRetrySaysWhyAndSomeoneElsesCannotBeRetried() async throws {
    let desk = GroupDesk()
    let (_, retries, retry) = try await start(desk)
    await desk.world.next(.refuse(400, "This group was tidied. Restore it to keep talking."))
    await retries.retry(retry)
    #expect(retries.problem(for: retry.runId) == "This group was tidied. Restore it to keep talking.")
    #expect(retries.canRetry(retry))
    #expect(retries.canRetry(.init(botId: "chef", chatId: "c1", runId: "run-2", canRetry: false, failedModels: [])) == false)
  }

  @Test func signingOutEndsARetry() async throws {
    let desk = GroupDesk()
    let (_, retries, retry) = try await start(desk)
    await desk.world.next(.signOut)
    await retries.retry(retry)
    #expect(desk.signedOut == 1)
    #expect(retries.canRetry(retry) == false)
  }

  @Test func whatABotSawIsReadForOneReplyAndAReplyWithNothingSavedSaysSo() async throws {
    let desk = GroupDesk()
    _ = try await start(desk)
    guard case .window(let window) = await desk.rooms.window(groupId: "g1", runId: "run-1") else { Issue.record("Expected a window."); return }
    #expect(window.shown.first?.toBot == true && window.leftOutCount == 1 && window.memory.allowed.first?.title == "Likes lemon")
    #expect(await desk.rooms.window(groupId: "g1", runId: "run-9") == .nothingSaved)
    await desk.world.setReadsFail(true)
    #expect(await desk.rooms.window(groupId: "g1", runId: "run-1") == .failed)
  }
}
