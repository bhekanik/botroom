import Foundation
import Testing
@testable import BotroomCore

@Suite struct TranscriptWorkTests {
  static let input = #"{"id":1,"kind":"botroom.input","data":{"runId":"run"},"model":[{"role":"user","content":"Please read this page","timestamp":1000}]}"#
  static let call = #"{"id":2,"kind":"pi.assistant","model":[{"role":"assistant","content":[{"type":"toolCall","id":"read","name":"web_read","arguments":{"url":"https://private.example"}}]}]}"#
  static let result = #"{"id":3,"model":[{"role":"toolResult","toolCallId":"read","content":[{"type":"text","text":"private page contents"}]}]}"#
  static let reply = #"{"id":4,"journalEntryId":"reply-run","model":[{"role":"assistant","content":"Here is the summary","timestamp":17000}]}"#
  static func page(_ entries: [String], start: Int = 0, total: Int = 4, first: Int? = 1, last: Int? = 4, earlier: Bool = false, later: Bool = false) -> HTTPResult {
    RecordedTranscript.page(entries, start: start, total: total, firstId: first, lastId: last, hasEarlier: earlier, hasLater: later)
  }

  @Test func allViewHidesHostResetAndQuietMessagesAndCachesOnlySmallFacts() throws {
    let entries = [Self.input,
      #"{"id":90,"kind":"botroom.input","data":{"coordinator":true,"runId":"host","replyTo":{"unexpected":true}},"model":[{"role":"user","content":"secret host instruction"}]}"#,
      #"{"id":91,"kind":"botroom.input","data":{"continues":true},"model":[{"role":"user","content":"secret continuation"}]}"#,
      #"{"id":92,"kind":"pi.reset","model":[{"role":"user","content":"secret handoff"}]}"#,
      #"{"id":93,"model":[{"role":"assistant","quiet":true,"content":"secret quiet text"}]}"#,
      Self.call, Self.result, Self.reply]
    let page = try #require(TranscriptPage.decode(Self.page(entries).body, view: .nerd))
    #expect(page.messages.map(\.text) == ["Please read this page", "Here is the summary"])
    let encoded = try JSONEncoder().encode(page)
    let cache = String(decoding: encoded, as: UTF8.self)
    for hidden in ["secret", "private page contents", "private.example"] { #expect(!cache.contains(hidden)) }
    #expect(page.entryIds.count == entries.count)
  }

  @Test func aQuietFailureKeepsItsOutcomeWithoutExposingInternalWords() throws {
    let entry = #"{"id":8,"model":[{"role":"assistant","quiet":true,"content":"private debug text","errorMessage":"Could not finish."}]}"#
    for view in [TranscriptView.standard, .nerd] {
      let page = try #require(TranscriptPage.decode(Self.page([entry]).body, view: view))
      #expect(page.messages.first?.text == "")
      #expect(page.messages.first?.failure == "Could not finish.")
    }
  }

  @Test func aTypedFailureShowsThePlainReasonAndKeepsTheRawErrorAsDetail() throws {
    let entry = #"{"id":8,"model":[{"role":"assistant","content":[],"errorMessage":"402 insufficient_quota","failure":{"kind":"credits","text":"OpenAI credits ran out"}}]}"#
    let page = try #require(TranscriptPage.decode(Self.page([entry]).body, view: .standard))
    #expect(page.messages.first?.failure == "OpenAI credits ran out")
    #expect(page.messages.first?.failureDetail == "402 insufficient_quota")
  }

  @Test func aLostConnectionRightAfterAFailureJoinsItsRow() throws {
    let first = #"{"id":8,"model":[{"role":"assistant","content":[],"errorMessage":"503","failure":{"kind":"overloaded","text":"The provider is busy"}}]}"#
    let second = #"{"id":9,"model":[{"role":"assistant","content":[],"errorMessage":"may have been sent","failure":{"kind":"restart","text":"The connection was cut off"}}]}"#
    let messages = try #require(TranscriptPage.decode(Self.page([first, second], total: 9, last: 9).body, view: .standard)).messages
    let shown = TranscriptRow.rows(messages, calendar: .current).compactMap { row in if case .message(let message) = row { message } else { nil } }
    #expect(messages.count == 2 && shown.map(\.id) == [messages[1].id])
    #expect(shown.first?.failure == "The provider is busy" && shown.first?.failureDetail == "503\nmay have been sent")
    let answer = TranscriptMessage(id: "5", entryId: "5", speaker: .bot, text: "Here it is")
    #expect(TranscriptRow.rows([messages[0], answer, messages[1]], calendar: .current).filter { if case .message = $0 { true } else { false } }.count == 3)
  }

  @Test func aSavedChatFromBeforeFailureKindsStillShowsOneRow() {
    func saved(_ id: String, _ failure: String, _ detail: String) -> TranscriptMessage {
      var message = TranscriptMessage(id: id, entryId: id, speaker: .bot, text: "", failure: failure)
      message.failureDetail = detail
      return message
    }
    let busy = saved("8", "The provider is busy", "503")
    let lost = saved("9", "A restart cut it short", "The original model request may have been sent. Recover its native outcome before starting new work.")
    let other = saved("9", "Out of credits", "402")
    func shown(_ messages: [TranscriptMessage]) -> [TranscriptMessage] {
      TranscriptRow.rows(messages, calendar: .current).compactMap { row in if case .message(let message) = row { message } else { nil } }
    }
    #expect(shown([busy, lost]).map(\.failure) == ["The provider is busy"])
    #expect(shown([busy, other]).count == 2)
  }

  @Test func aFailureRecoversWhileTheBotWorksAndIsPastOnceSomethingFollowsIt() {
    let asked = TranscriptMessage(id: "1", entryId: "1", speaker: .person, text: "Plan my week")
    let failed = TranscriptMessage(id: "2", entryId: "2", speaker: .bot, text: "", failure: "The provider is busy")
    let retried = TranscriptMessage(id: "3", entryId: "3", speaker: .person, text: "Plan my week", retryOf: "run")
    let another = TranscriptMessage(id: "4", entryId: "4", speaker: .person, text: "Never mind")
    let answer = TranscriptMessage(id: "5", entryId: "5", speaker: .bot, text: "Here it is")
    #expect(FailureMoment.of(failed, in: [asked, failed], working: true) == .recovering)
    #expect(FailureMoment.of(failed, in: [asked, failed, retried], working: true) == .recovering)
    #expect(FailureMoment.of(failed, in: [asked, failed], working: false) == .current)
    #expect(FailureMoment.of(failed, in: [asked, failed, another], working: true) == .past)
    #expect(FailureMoment.of(failed, in: [asked, failed, retried, answer], working: false) == .past)
  }

}

@MainActor @Suite struct TranscriptViewSwitchTests {
  let address = try! BotroomAddress.parse("room.example.com")
  func empty(_ start: Int, _ total: Int) -> HTTPResult { TranscriptWorkTests.page([], start: start, total: total, first: nil, last: nil) }

  @Test func aFilteredLastEntryCannotChaseNewLivePagesForever() async throws {
    let old = TranscriptWorkTests.page([TranscriptWorkTests.input, TranscriptWorkTests.call], total: 3, last: 2)
    let replacement = TranscriptWorkTests.page([TranscriptWorkTests.input], total: 10, last: 4, later: true)
    let crossed = TranscriptWorkTests.page([RecordedTranscript.person(5, "A later visible message")], start: 5, total: 11, first: 5, last: 9, later: true)
    let server = NerdServer([old, replacement, crossed])
    let store = ConversationStore(chatId: "c", address: address, cookie: "synthetic", client: TranscriptClient(http: server), minimumGap: .zero, view: .nerd)
    await store.open()
    await store.setView(.standard)
    #expect(store.view == .standard && store.viewError == nil)
    #expect(store.window?.messages.map(\.text) == ["Please read this page", "A later visible message"])
    #expect(await server.requests.count == 3)
    store.close()
  }

  @Test(arguments: [false, true])
  func aPreferenceChangedElsewhereCannotHideTheOnlyOfflineHistory(nerd: Bool) async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let cache = TranscriptCache(directory: directory)
    let oldView: TranscriptView = nerd ? .standard : .nerd
    let page = try #require(TranscriptPage.decode(TranscriptWorkTests.page([TranscriptWorkTests.input, TranscriptWorkTests.call, TranscriptWorkTests.result, TranscriptWorkTests.reply]).body, view: oldView))
    #expect(cache.save([page], chatId: "c", view: oldView))
    let store = ConversationStore(chatId: "c", address: address, cookie: "synthetic", client: TranscriptClient(http: FakeServer()), cache: cache, view: nerd ? .nerd : .standard)
    #expect(store.window?.messages == page.messages)
    #expect(store.window?.workFacts.isEmpty == true)
    await store.open()
    #expect(store.window?.messages == page.messages)
    #expect(store.view == .standard)
    if nerd { #expect(store.viewError != nil) }
    store.close()
  }

}
