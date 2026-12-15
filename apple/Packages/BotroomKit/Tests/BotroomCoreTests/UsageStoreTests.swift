import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct UsageStoreTests {
  private let address = try! BotroomAddress.parse("room.example.com")

  private func store(_ server: SettingsServer, current: @escaping @MainActor () -> Bool = { true },
                     signedOut: @escaping @MainActor () -> Void = {}) -> UsageStore {
    UsageStore(address: address, cookie: "fixture", http: server, isCurrent: current, onSignedOut: signedOut)
  }

  private func server(_ reports: [Report], posts: [SettingsServer.Post] = [], holds: Bool = false) -> SettingsServer {
    SettingsServer(page: "/api/v1/usage", pages: reports.map(\.reply), posts: posts, holdsPosts: holds)
  }

  @Test func settingALimitTakesTheMonthTheServerSendsBack() async throws {
    let server = server([Report()], posts: [.reply(Report(speechCap: 20_000_000).reply)])
    let usage = store(server)
    await usage.refresh()
    #expect(await usage.set(.budget(source: "speech", monthlyUsd: 20)))
    #expect(usage.book?.report.budget("speech")?.capMicros == 20_000_000 && usage.canChange)
    #expect(try await server.body(0) == #"{"monthlyUsd":20,"source":"speech"}"#)
    #expect(await server.requests.filter { $0.url?.path == "/api/v1/usage" }.count == 1)
  }

  @Test func removingALimitSendsAnExplicitNull() async throws {
    let server = server([Report(overallCap: 50_000_000)], posts: [.reply(Report().reply)])
    let usage = store(server)
    await usage.refresh()
    #expect(await usage.set(.budget(source: UsageLimit.overall, monthlyUsd: nil)))
    #expect(try await server.body(0) == #"{"monthlyUsd":null,"source":"overall"}"#)
    #expect(usage.book?.report.overall.capMicros == nil)
  }

  @Test func aLostLimitIsReadBackAndNeverSentAgain() async {
    let server = server([Report(), Report(speechCap: 12_500_000)], posts: [.lost])
    let usage = store(server)
    await usage.refresh()
    #expect(await usage.set(.budget(source: "speech", monthlyUsd: 12.5)))
    #expect(usage.error == nil && usage.canChange)
    #expect(await server.sent.count == 1)
  }

  @Test func aLostFixedCostIsFoundInTheNextReadAndNotAddedTwice() async {
    let failed = SettingsServer(page: "/api/v1/usage", pages: [Report().reply, ScriptedTranscripts.missing, Report(fixed: [("f1", "Server", 12_000_000)]).reply], posts: [.lost])
    let usage = store(failed)
    await usage.refresh()
    #expect(!(await usage.set(.addFixed(name: "Server", monthlyUsd: 12))))
    #expect(usage.error(for: .addFixed) != nil && !usage.canChange)
    #expect(!(await usage.set(.addFixed(name: "Server", monthlyUsd: 12))))
    await usage.refresh()
    #expect(usage.settledLate == .addFixed(name: "Server", monthlyUsd: 12))
    usage.acknowledgeSettled()
    #expect(usage.settledLate == nil && usage.error == nil)
    #expect(await failed.sent.count == 1)
  }

  @Test func anEqualCostThatWasAlreadyThereDoesNotCountAsAdded() async {
    let one = Report(fixed: [("f1", "Server", 12_000_000)])
    let usage = store(server([one, one], posts: [.lost]))
    await usage.refresh()
    #expect(!(await usage.set(.addFixed(name: "Server", monthlyUsd: 12))))
    #expect(usage.error(for: .addFixed) == "Could not connect to Botroom. Check again." && usage.settledLate == nil)
  }

  @Test func aRefusalKeepsTheServersWordsByTheChange() async {
    let server = server([Report(fixed: [("f1", "Server", 12_000_000)])], posts: [.reply(SettingsServer.refusal("Only the workspace owner can add fixed costs.", status: 403)), .reply(SettingsServer.refusal("That fixed cost isn’t yours or no longer exists."))])
    let usage = store(server)
    await usage.refresh()
    #expect(!(await usage.set(.addFixed(name: "Domain", monthlyUsd: 2))))
    #expect(usage.error(for: .addFixed) == "Only the workspace owner can add fixed costs.")
    #expect(!(await usage.set(.removeFixed(id: "f1"))))
    #expect(usage.error(for: .fixed("f1")) == "That fixed cost isn’t yours or no longer exists." && usage.error(for: .addFixed) == nil)
    #expect(await server.sent.last?.url?.path == "/api/v1/fixed-costs/f1/remove")
  }

  @Test func aMemberHasNoFixedCostsAndNoWorkspaceTotal() async throws {
    let usage = store(server([Report(owner: false)]))
    await usage.refresh()
    let report = try #require(usage.book?.report)
    #expect(!report.owner && report.fixed.isEmpty && report.workspace == nil)
  }

  @Test func monthsReadTheirOwnReportAndStopAtBothEnds() async throws {
    let server = server([Report(), Report(month: "2026-11")])
    let usage = store(server)
    await usage.refresh()
    #expect(usage.shownMonth == "2026-12" && !usage.canGoForward && usage.canGoBack)
    await usage.go(by: 1)
    await usage.go(by: -1)
    #expect(usage.shownMonth == "2026-11" && !usage.isThisMonth && usage.canGoForward && !usage.isPlaceholder)
    #expect(await server.requests.contains { $0.url?.query() == "month=2026-11" })
  }

  @Test func aLimitChangedWhileAPastMonthShowsReadsThatMonthAgain() async {
    let past = Report(month: "2026-11")
    let server = server([Report(), past, Report(month: "2026-11", speechCap: 5_000_000)], posts: [.reply(Report(speechCap: 5_000_000).reply)])
    let usage = store(server)
    await usage.refresh()
    await usage.go(by: -1)
    #expect(await usage.set(.budget(source: "speech", monthlyUsd: 5)))
    #expect(usage.book?.report.month == "2026-11" && usage.book?.report.budget("speech")?.capMicros == 5_000_000)
  }

  @Test func aMonthThatCannotBeReadKeepsTheLastOneAndHoldsChanges() async {
    let server = SettingsServer(page: "/api/v1/usage", pages: [Report().reply, ScriptedTranscripts.missing])
    let usage = store(server)
    await usage.refresh()
    await usage.go(by: -1)
    #expect(usage.isPlaceholder && usage.book?.report.month == "2026-12" && usage.error != nil && !usage.canChange)
  }

  @Test func aSignedOutReplyEndsTheSessionAndALateOneDoesNot() async {
    var ended = 0
    let first = store(server([Report()], posts: [.reply(SettingsServer.unauthorized)]), signedOut: { ended += 1 })
    await first.refresh()
    await first.set(.budget(source: "speech", monthlyUsd: 5))
    #expect(ended == 1)
    let held = server([Report()], posts: [.reply(SettingsServer.unauthorized)], holds: true)
    let late = store(held, signedOut: { ended += 1 })
    await late.refresh()
    let save = Task { await late.set(.budget(source: "speech", monthlyUsd: 5)) }
    await held.waitForHold()
    late.suspend()
    await held.release()
    _ = await save.value
    #expect(ended == 1 && !late.canChange)
  }

  @Test func botsShareTheLargestNumberAndRemovedBotsJoinOneLine() async throws {
    let usage = store(server([Report()]))
    await usage.refresh()
    let lines = try #require(usage.book).botLines
    #expect(lines.map(\.id) == ["butler", "removed"] && lines.map(\.removed) == [0, 2] && lines.map(\.amountMicros) == [6_000_000, 2_000_000])
    #expect(lines.map(\.share) == [0.75, 0.25] && usage.book?.modelName(lines[0].model) == "GPT-5.5")
    #expect(usage.book?.jobLines.map(\.share) == [1])
  }

  @Test func aBotsMonthUsesTheWebsWords() async {
    let server = SettingsServer(page: "/api/v1/usage", pages: [Report().reply])
    let month = MonthUsageStore(address: address, cookie: "fixture", http: server, isCurrent: { true }, onSignedOut: {})
    #expect(month.line(forBot: "butler") == .loading)
    await month.refresh()
    #expect(month.line(forBot: "butler") == .words("$6.00 · 9 tokens") && month.line(forBot: "gone-2") == .words("$0.50") && month.line(forBot: "new") == .words("Nothing yet"))
    let failing = MonthUsageStore(address: address, cookie: "fixture", http: SettingsServer(page: "/api/v1/usage", pages: [SettingsServer.refusal("Down", status: 503)]), isCurrent: { true }, onSignedOut: {})
    await failing.refresh()
    #expect(failing.line(forBot: "butler") == .failed)
    #expect(await server.requests.allSatisfy { $0.url?.query == nil && $0.httpMethod != "POST" })
  }
}

@Suite struct UsageWordsTests {
  @Test func numbersReadAsTheWebWritesThem() {
    #expect([0, 4_200, 1_234_500_000, 12_345_000].map { UsageWords.money($0) } == ["$0.00", "$0.0042", "$1,234.50", "$12.35"])
    #expect([0, 999, 1_000, 12_340, 250_400, 1_500_000, 3e9].map { UsageWords.tokens($0) } == ["0", "999", "1k", "12.3k", "250k", "1.5M", "3B"])
    #expect([0, 59, 60, 3_599, 3_600, 5_400].map { UsageWords.duration($0) } == ["0s", "59s", "1m", "1h", "1h", "1h 30m"])
    #expect([0, 500_000, 2_500_000, 1_000_000_000].map { UsageWords.tick($0, .money) } == ["$0", "$0.50", "$2.5", "$1,000"])
    #expect([0, 3, 7, 41].map(UsageWords.niceMax) == [1, 4, 10, 50])
  }

  @Test func changesDatesAndMonthsMatchTheWeb() throws {
    let enGB = Locale(identifier: "en_GB")
    #expect(UsageWords.delta(0, 0) == nil && UsageWords.delta(5, 0)?.label == "New" && UsageWords.delta(100, 100)?.label == "Same")
    #expect(UsageWords.delta(150, 100) == .init(direction: .up, label: "50%") && UsageWords.delta(25, 100) == .init(direction: .down, label: "75%"))
    #expect(UsageWords.month("2026-01", locale: enGB) == "January 2026" && UsageWords.shift("2026-01", by: -1) == "2025-12" && UsageWords.shift("2026-12", by: -24) == "2024-12")
    #expect(UsageWords.day("2026-11-03", locale: enGB) == "Tue 3 Nov" && UsageWords.runTime(1_793_696_700_000, timezone: "Europe/London", locale: enGB) == "3 Nov, 09:05")
    let report = try #require(UsageReport.decode(Report().reply.body))
    #expect(UsageWords.compared(report, locale: enGB) == "vs 1–2 Nov")
    #expect(UsageWords.summary(report, .money, locale: enGB) == "Money per day, December 2026. Total $8.00; highest Tue 1 Dec at $5.00.")
    #expect(UsageWords.summary(report, .time, locale: enGB) == "Computer time per day, December 2026. Nothing recorded.")
    #expect(UsageWords.describe(report.daily[0], .money) == "$5.00, OpenRouter $4.00, Voice $1.00")
    #expect(UsageWords.unreported(report.plans) == "1 Claude Code session not reported by Claude Code, so those sessions count without tokens.")
  }

  @Test func amountsFollowTheWebsRules() {
    #expect(UsageLimit.parse(" $12.50 ") == .usd(12.5) && UsageLimit.parse("100000") == .usd(100_000))
    #expect(UsageLimit.parse("12.505") == .problem("Enter an amount in dollars, like 20 or 12.50.") && UsageLimit.parse("12,5") == UsageLimit.parse("abc"))
    #expect(UsageLimit.parse("0.00") == .problem("Set at least $0.01, or remove the limit.") && UsageLimit.parse("100001") == .problem("Set at most $100,000."))
    #expect(UsageLimit.parseFixed(name: " ", amount: "1") == .problem("Name the cost, like “Server”."))
    #expect(UsageLimit.parseFixed(name: " Server ", amount: "12") == .cost(name: "Server", usd: 12) && UsageLimit.parseFixed(name: "S", amount: "0") == .problem("Set at least $0.01, or leave it out."))
    #expect(UsageLimit.amount(12_500_000) == "12.50" && UsageLimit.amount(nil).isEmpty)
    let reached = UsageReport.Budget(source: "web_search", capMicros: 5_000_000, spentMicros: 5_100_000, state: .reached)
    #expect(UsageLimit.help(reached) == "$5.10 of $5.00. New web searches (bots answer from what they already know) stop until next month or a higher limit.")
    #expect(UsageLimit.removeTitle("cloud_computer") == "Remove the cloud computers monthly limit?" && UsageLimit.removeMessage("overall", capMicros: 5_000_000) == "Paid work across all services won’t stop at $5.00 any more.")
  }
}

private struct Report {
  var month = "2026-12"
  var owner = true
  var overallCap: Int?
  var speechCap: Int?
  var fixed: [(String, String, Int)] = []

  var reply: HTTPResult {
    func number(_ value: Int?) -> String { value.map(String.init) ?? "null" }
    let costs = fixed.map { #"{"id":"\#($0.0)","name":"\#($0.1)","monthlyMicros":\#($0.2),"startsAt":0,"endsAt":null}"# }.joined(separator: ",")
    let total = #"{"moneyMicros":8000000,"tokens":0,"computerSeconds":0,"events":4}"#
    return SettingsServer.ok(#"""
    {"month":"\#(month)","currentMonth":"2026-12","timezone":"Europe/London","from":0,"to":1,"today":"2026-12-02","previousMonth":"2026-11","comparedTo":"same_time_last_month","owner":\#(owner),
     "totals":\#(total),"previous":\#(total),"workspace":\#(owner ? total : "null"),"householdUse":[],
     "budgets":[{"source":"speech","capMicros":\#(number(speechCap)),"spentMicros":1000000,"state":"ok"}],"overall":{"capMicros":\#(number(overallCap)),"spentMicros":8000000,"state":"later"},
     "fixed":[\#(costs)],"plans":[{"id":"chatgpt","label":"ChatGPT","tokens":0,"previousTokens":0,"unreported":2},{"id":"claude","label":"Claude Code","tokens":0,"previousTokens":0,"unreported":1}],
     "daily":[{"day":"2026-12-01","money":{"openrouter":4000000,"speech":1000000,"web_search":0,"cloud_computer":0,"manual":0},"tokens":{},"seconds":{}},
              {"day":"2026-12-02","money":{"openrouter":3000000},"tokens":{"openrouter":10},"seconds":{}}],
     "bots":[{"botId":"gone-1","amountMicros":1500000,"tokens":0,"seconds":0,"events":1,"model":"x"},{"botId":"butler","amountMicros":6000000,"tokens":9,"seconds":0,"events":2,"model":"gpt-5.5"},{"botId":"gone-2","amountMicros":500000,"tokens":0,"seconds":0,"events":1,"model":null}],
     "jobs":[{"job":"conversation","amountMicros":8000000,"tokens":9,"seconds":0,"events":4,"unreported":0}],
     "topRuns":[{"runId":"run-1","at":1793696700000,"botId":"butler","chatId":"chat-1","kind":"conversation","model":"gpt-5.5","amountMicros":6000000,"tokens":9,"metered":true}]}
    """#)
  }
}
