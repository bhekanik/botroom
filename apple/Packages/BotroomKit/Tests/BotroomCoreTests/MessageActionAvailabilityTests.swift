import Foundation
import Testing
@testable import BotroomCore

@Suite struct MessageActionAvailabilityTests {
  private let asked = TranscriptMessage(id: "1/0", entryId: "1", speaker: .person, text: "Compare", runId: "run-1", reference: .init(entryId: "1", messageIndex: 0))
  private let reply = TranscriptMessage(id: "2/0", entryId: "2", speaker: .bot, text: "Stay A", runId: "run-1", reference: .init(entryId: "2", messageIndex: 0))
  private let failure = TranscriptMessage(id: "3/0", entryId: "3", speaker: .bot, text: "", failure: "Unavailable", runId: "run-1")

  private func make(_ messages: [TranscriptMessage], status: String? = "completed", busy: Bool = false, write: Bool = true, owner: Bool = true,
                    working: Bool = false, models: Bool = true, connected: Bool = true, replacing: Bool = false) -> MessageActionAvailability {
    MessageActionAvailability(messages: messages, chat: RunChat(id: "c", botId: "b", busy: busy, lastRunStatus: status),
                              access: ConversationAccess(canWrite: write, ownsBot: owner), working: working, hasOtherModels: models,
                              connected: connected, replacing: replacing, saving: false)
  }
  private func offered(_ availability: MessageActionAvailability, _ message: TranscriptMessage) -> [MessageAction] {
    MessageAction.allCases.filter { availability.offers($0, on: message) }
  }

  @Test func theNewestAnsweredTurnOffersEverything() {
    let all = make([asked, reply])
    #expect(offered(all, reply) == [.regenerate, .saveMemory, .saveToLibrary, .copyLink, .regenerateWithModel])
    #expect(offered(all, asked) == [.edit])
    #expect(MessageAction.allCases.allSatisfy(all.enables))
  }

  @Test func onlyTheNewestTurnChangesAndOlderRepliesKeepTheirSaves() {
    let next = TranscriptMessage(id: "5/0", entryId: "5", speaker: .person, text: "Then?", runId: "run-2")
    let availability = make([asked, reply, next])
    #expect(offered(availability, reply) == [.saveMemory, .saveToLibrary, .copyLink])
    #expect(offered(availability, asked).isEmpty && offered(availability, next) == [.edit])
  }

  @Test func aRunningOrUnfinishedTurnIsNotReplaced() {
    for availability in [make([asked, reply], busy: true), make([asked, reply], working: true), make([asked, reply], status: "running"), make([asked, reply], status: nil)] {
      #expect(offered(availability, reply) == [.saveMemory, .saveToLibrary, .copyLink] && offered(availability, asked).isEmpty)
    }
    let failed = make([asked, failure], status: "failed")
    #expect(offered(failed, asked) == [.edit] && offered(failed, failure).isEmpty && failed.latestReply == nil)
  }

  @Test func aCutReplyIsOfferedAgainUntilWorkStarts() {
    func cut(_ messages: [TranscriptMessage], _ status: String, busy: Bool = false, working: Bool = false, latest: String = "run-9") -> CutReply? {
      let chat = RunChat(id: "c", botId: "b", busy: busy, lastRunStatus: status, lastRunId: latest)
      return MessageActionAvailability(messages: messages, chat: chat, retry: RunRetry(runId: "run-9", canRetry: true), access: nil, working: working, hasOtherModels: false, connected: true, replacing: false, saving: false).cut
    }
    #expect(cut([asked, reply], "interrupted") == CutReply(messageId: reply.id, runId: "run-9", ranOutOfTime: false, canRetry: true))
    #expect(cut([asked], "expired") == CutReply(messageId: asked.id, runId: "run-9", ranOutOfTime: true, canRetry: true))
    #expect(cut([asked, failure], "interrupted") == nil && cut([asked, reply], "completed") == nil)
    #expect(cut([asked, reply], "interrupted", latest: "run-10") == nil)
    #expect(cut([asked], "interrupted", busy: true) == nil && cut([asked], "interrupted", working: true) == nil)
  }

  @Test func startedWorkIsSaidOnlyForTheLatestRun() {
    func said(_ latest: String, _ started: Bool?) -> Bool {
      MessageActionAvailability(messages: [asked, failure], chat: RunChat(id: "c", botId: "b", lastRunStatus: "failed", lastRunId: latest),
                                retry: RunRetry(runId: "run-1", canRetry: true, startedWork: started), access: nil, working: false,
                                hasOtherModels: false, connected: true, replacing: false, saving: false).startedWork
    }
    #expect(said("run-1", true) && !said("run-2", true) && !said("run-1", nil))
  }

  @Test func accessDecidesWhoMayWriteAndRemember() {
    #expect(offered(make([asked, reply], write: false), reply) == [.saveMemory, .copyLink])
    #expect(offered(make([asked, reply], write: false), asked).isEmpty)
    #expect(offered(make([asked, reply], owner: false), reply) == [.regenerate, .saveToLibrary, .copyLink, .regenerateWithModel])
    #expect(offered(make([asked, reply], models: false), reply) == [.regenerate, .saveMemory, .saveToLibrary, .copyLink])
    let unknown = MessageActionAvailability(messages: [asked, reply], chat: nil, access: nil, working: false, hasOtherModels: true, connected: false, replacing: false, saving: false)
    #expect(offered(unknown, reply) == [.copyLink] && offered(unknown, asked).isEmpty)
  }

  @Test func offlineOrBusyActionsAreDisabled() {
    let offline = make([asked, reply], connected: false)
    #expect(MessageAction.allCases.filter(offline.enables) == [.copyLink])
    #expect(MessageAction.allCases.filter(make([asked, reply], replacing: true).enables) == [.saveMemory, .saveToLibrary, .copyLink])
  }

  @Test func aReplacedReplyPointsAtTheNewerOneAndLosesItsActions() {
    let again = TranscriptMessage(id: "4/0", entryId: "4", speaker: .person, text: "Compare", runId: "run-2", retryOf: "run-1")
    let newer = TranscriptMessage(id: "5/0", entryId: "5", speaker: .bot, text: "Stay B", runId: "run-2", reference: .init(entryId: "5", messageIndex: 0))
    let availability = make([asked, reply, again, newer])
    #expect(availability.replacements == [reply.id: MessageReplacement(newer: newer.reference)])
    #expect(offered(availability, reply).isEmpty && availability.latestReply == newer.id && availability.latestOwn == asked.id)
  }

  @Test func anEditReplacesTheMessageAndItsReply() {
    var edited = TranscriptMessage(id: "4/0", entryId: "4", speaker: .person, text: "Compare three", runId: "run-2", reference: .init(entryId: "4", messageIndex: 0))
    edited.editOf = "run-1"
    let availability = make([asked, reply, failure, edited])
    #expect(availability.replacements == [asked.id: MessageReplacement(newer: edited.reference), reply.id: MessageReplacement(newer: nil)])
    #expect(availability.latestOwn == edited.id)
  }

  @Test func anEditAfterARegenerateStillReplacesTheMessageItChanged() {
    let again = TranscriptMessage(id: "4/0", entryId: "4", speaker: .person, text: "Compare", runId: "run-2", retryOf: "run-1")
    let newer = TranscriptMessage(id: "5/0", entryId: "5", speaker: .bot, text: "Stay B", runId: "run-2")
    var edited = TranscriptMessage(id: "6/0", entryId: "6", speaker: .person, text: "Compare three", runId: "run-3", reference: .init(entryId: "6", messageIndex: 0))
    edited.editOf = "run-2"
    let replacements = MessageReplacement.all(in: [asked, reply, again, newer, edited])
    #expect(Set(replacements.keys) == [asked.id, reply.id, newer.id] && replacements[asked.id]?.newer == edited.reference)
  }

  @Test func theTranscriptKeepsWhatAnEditReplaced() throws {
    let body = #"{"data":{"entries":[{"id":3,"kind":"botroom.input","data":{"runId":"run-2","retryOf":"run-1","edited":true},"model":[{"role":"user","content":"Other words"}]},{"id":4,"kind":"botroom.input","data":{"runId":"run-3","retryOf":"run-2"},"model":[{"role":"user","content":"Other words"}]}],"window":{"start":0,"total":2,"firstId":3,"lastId":4,"hasEarlier":false,"hasLater":false}},\#(ScriptedCommands.meta)}"#
    let messages = try #require(TranscriptPage.decode(Data(body.utf8))).messages
    #expect(messages.map(\.editOf) == ["run-1", nil] && messages.map(\.retryOf) == [nil, "run-2"])
    #expect(try JSONDecoder().decode(TranscriptMessage.self, from: JSONEncoder().encode(messages[0])) == messages[0])
  }
}
