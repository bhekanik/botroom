import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct TranscriptCacheTests {
  private func page(_ ids: Range<Int>, start: Int, total: Int, extraMessages: Bool = false) -> TranscriptPage {
    let ids = ids.map(String.init)
    var messages = ids.map { TranscriptMessage(id: "\($0)/0", entryId: $0, speaker: .bot, text: "Entry \($0)") }
    if extraMessages {
      messages += ids.map { TranscriptMessage(id: "\($0)/1", entryId: $0, speaker: .person, text: "Another message in \($0)") }
    }
    return TranscriptPage(entryIds: ids, messages: messages,
                          window: .init(start: start, total: total, firstId: ids.first, lastId: ids.last,
                                        hasEarlier: start > 0, hasLater: false), liveText: nil)
  }

  @Test func theEntryLimitKeepsEveryMessageOfTheRetainedEntries() throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let cache = TranscriptCache(directory: directory)
    #expect(cache.save([page(0..<100, start: 0, total: 100, extraMessages: true),
                       page(100..<150, start: 100, total: 150, extraMessages: true)], chatId: "c"))
    #expect(cache.load(chatId: "c")?.window.messages.count == 300)
    let saved = try #require(cache.load(chatId: "c"))
    let unsafe = TranscriptPage(entryIds: saved.pages[0].entryIds, messages: saved.pages[0].messages,
                                window: saved.pages[0].window, liveText: "Unfinished private reply")
    #expect(!cache.save([unsafe], chatId: "c"))
    #expect(cache.load(chatId: "c")?.window.messages.count == 300)
    #expect(!cache.save([page(0..<151, start: 0, total: 151)], chatId: "c"))
    #expect(cache.load(chatId: "c")?.window.messages.count == 300)
  }

  @Test func theLeastRecentlyReadConversationLeavesTheFullCache() throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let cache = TranscriptCache(directory: directory)
    let limit = TranscriptCache.maximumConversations
    for index in 0..<limit { #expect(cache.save([page(0..<1, start: 0, total: 1)], chatId: "c\(index)")) }
    #expect(cache.load(chatId: "c0") != nil)
    #expect(cache.save([page(0..<1, start: 0, total: 1)], chatId: "c\(limit)"))
    #expect(cache.load(chatId: "c0") != nil)
    #expect(cache.load(chatId: "c1") == nil)
    let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
    #expect(files.filter { $0.pathExtension == "json" }.count == limit)
    #expect(cache.save([page(0..<1, start: 0, total: 1)], chatId: String(repeating: "../long-id/", count: 40)))
    #expect(try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).count == limit)
  }

  @Test(arguments: [false, true])
  func endingSignInClearsCachedTextWithoutTouchingAnotherAccount(expired: Bool) async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse("cache.example.com")
    let profile = ConnectionProfile(address: address, account: Account(id: "u1", name: "A", email: "a@example.com"))
    let other = ConnectionProfile(address: address, account: Account(id: "u2", name: "B", email: "b@example.com"))
    let roster = RosterCache(base: directory)
    #expect(roster.save([RosterBot(id: "b", name: "A")], partition: profile.partition, chatIds: ["b": "c"]))
    #expect(roster.save([RosterBot(id: "b", name: "B")], partition: other.partition, chatIds: ["b": "c"]))
    #expect(roster.transcripts(partition: profile.partition).save([page(0..<1, start: 0, total: 1)], chatId: "c"))
    #expect(roster.transcripts(partition: other.partition).save([page(10..<11, start: 0, total: 1)], chatId: "c"))
    let draft = DraftStore(partition: profile.partition, base: directory)
    #expect(draft.save("Keep my unsent words", botId: "b"))
    let ledger = CommandLedger(partition: profile.partition, base: directory)
    try ledger.upsert(PendingOperation(id: UUID().uuidString, kind: .runStop, target: "r", body: Data("{}".utf8)))
    let vault = MemorySessionVault()
    try vault.write("fixture", origin: address.originHeader, accountId: profile.account.id)
    let http = FakeServer()
    http.replies = ["GET /api/v1/capabilities": FakeServer.capabilities()]
    let account = AccountStore(auth: AuthClient(http: http), vault: vault, profiles: MemoryProfileStore(StoredProfiles(active: profile, allowServices: true)),
                               currentBuild: "202611142238", allowLoopbackHTTP: false, rosterCache: roster)
    await account.launch()
    #expect(account.currentProfile == profile)
    if expired { account.sessionEnded(for: profile) } else { await account.signOut() }
    #expect(roster.load(partition: profile.partition) == nil)
    #expect(roster.transcripts(partition: profile.partition).load(chatId: "c") == nil)
    #expect(draft.load(botId: "b") == (expired ? "Keep my unsent words" : ""))
    #expect(ledger.load().count == (expired ? 1 : 0))
    #expect(roster.transcripts(partition: other.partition).load(chatId: "c")?.window.messages.first?.text == "Entry 10")
  }

}
