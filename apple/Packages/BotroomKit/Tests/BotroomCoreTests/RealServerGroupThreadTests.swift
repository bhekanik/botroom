import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite(.enabled(if: ProcessInfo.processInfo.environment["BOTROOM_REAL_HOUSEHOLD_ORIGIN"] != nil))
struct RealServerGroupThreadTests {
  @Test func theOwnerReadsABotsThreadInsideAGroup() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_HOUSEHOLD_ORIGIN"]), allowLoopbackHTTP: true)
    let room = RoomStore(profile: ConnectionProfile(address: address, account: Account(id: "fixture-owner", name: "Sam Rivera", email: "owner@example.test")),
                         cookie: "fixture", cache: RosterCache(base: directory), storageBase: directory, onSignedOut: {})
    defer { room.endSession() }
    await room.read()
    await room.groups.read()
    let made = room.groups.startNewGroup()
    await made.refresh()
    let person = try #require(made.choices.people.first, "A household server has another person.")
    let bot = try #require(made.choices.bots.first { $0.mine })
    made.togglePerson(person.key)
    made.toggleBot(bot.id)
    made.name = "Thread check \(UUID().uuidString.prefix(4))"
    made.text = "Hello from the thread check"
    await made.create()
    let groupId = try #require(made.created, "\(made.problem ?? "")")
    await room.groups.read()
    let group = try #require(room.groups.conversation(for: groupId))
    await group.open()
    var thread: String?
    for _ in 0..<120 where thread == nil {
      await group.refresh()
      thread = group.conversation?.items.first { !$0.you && $0.chatId != nil }?.chatId
      if thread == nil { try await Task.sleep(for: .milliseconds(250)) }
    }
    let chatId = try #require(thread, "The bot replied in the group.")
    let read = room.conversation(chatId: chatId)
    await read.open()
    #expect(read.window?.messages.contains { $0.speaker == .bot } == true, "The owner reads the bot's thread inside the group.")
    let keep = Task { await room.keepConversation(chatId: chatId) }
    defer { keep.cancel() }
    while room.keptChats[chatId] == nil { await Task.yield() }
    await room.read()
    #expect(room.conversation(chatId: chatId) === read, "A roster read keeps the thread that an open sheet holds.")
  }
}
