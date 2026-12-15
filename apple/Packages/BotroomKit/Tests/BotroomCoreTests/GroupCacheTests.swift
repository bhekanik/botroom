import Foundation
import Testing
@testable import BotroomCore

@Suite struct GroupCacheTests {
  private func page(_ id: String, count: Int = 300) -> GroupConversation {
    let ids = (0..<count).map { "m\($0)" }
    let items = ids.map { GroupConversationItem(id: $0, kind: .person, at: 1000, body: "Saved words", author: "account:one", authorName: "BK", you: true, addressed: [], botId: nil, chatId: nil, failed: nil, failure: nil) }
    return GroupConversation(group: .init(id: id, name: "Weekend", revision: 1), entryIds: ids, items: items,
      window: .init(start: 0, total: count, firstId: ids.first, lastId: ids.last, hasEarlier: false, hasLater: false),
      status: [.init(botId: "chef", chatId: "backing", state: "thinking", target: nil, askerName: nil, forYou: true)],
      queued: [.init(botId: "chef", askerName: nil)], retry: [], readThrough: 99, unknownKinds: [])
  }

  @Test func savedHistoryKeepsAtMost150IdentitiesAndNeverClaimsLiveWork() throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: "group-cache-\(UUID())")
    defer { try? FileManager.default.removeItem(at: folder) }
    let cache = GroupCache(directory: folder)
    #expect(cache.save(page("g1")))
    let saved = try #require(cache.load(groupId: "g1"))
    #expect(saved.entryIds.count == 150)
    #expect(saved.entryIds.first == "m150")
    #expect(saved.window?.start == 150)
    #expect(saved.window?.hasEarlier == true)
    #expect(saved.status.isEmpty && saved.queued.isEmpty && saved.retry.isEmpty)
    #expect(saved.readThrough == 0)
  }

  @Test func membershipRemovalPurgesDerivedHistoryAndExpiryKeepsOnlyTheDraft() throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: "group-cache-\(UUID())")
    defer { try? FileManager.default.removeItem(at: folder) }
    let roster = RosterCache(base: folder)
    let one = roster.groups(partition: "account-one")
    let two = roster.groups(partition: "account-two")
    #expect(one.save(page("g1", count: 2)))
    #expect(one.save(page("g2", count: 2)))
    #expect(two.load(groupId: "g1") == nil)
    let drafts = GroupDraftStore(partition: "account-one", base: folder)
    try drafts.save(GroupDraft(groupId: "g1", text: "Keep these words"))
    #expect(one.retain(groupIds: ["g1"]))
    #expect(one.load(groupId: "g2") == nil)
    roster.wipeRoster(partition: "account-one")
    #expect(one.load(groupId: "g1") == nil)
    #expect(try drafts.load(groupId: "g1")?.text == "Keep these words")
    roster.wipe(partition: "account-one")
    #expect(try drafts.load(groupId: "g1") == nil)
  }

}
