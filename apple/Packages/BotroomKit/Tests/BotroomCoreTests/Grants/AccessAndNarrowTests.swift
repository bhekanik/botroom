import Foundation
import Testing
@testable import BotroomCore

@Suite struct AccessAndNarrowTests {
  @Test func anAccessCardShowsItsExactScope() throws {
    guard case .access(let files) = GrantFixtures.parsed(GrantFixtures.access()).content else { Issue.record("Expected access"); return }
    #expect(files.rows.map { "\($0.name): \($0.words)" } == ["Bot: PA", "Computer: Workbox", "Workspace: household", "Action: Write files"])
    #expect(files.preview.hasPrefix("Grant only typed write") && files.exact.contains("\"workspaceId\" : \"household\""))
    let budget = GrantFixtures.access(["access": ["kind": "cloud_budget", "minutes": 600, "botId": "pa"], "before": 300])
    guard case .access(let limit) = GrantFixtures.parsed(budget).content else { Issue.record("Expected access"); return }
    #expect(limit.rows.map(\.words) == ["600 minutes a month", "300 minutes a month"])
    #expect(GrantFixtures.parsed(GrantFixtures.access(status: "applied")).record(bot: "PA", zone: .gmt)?.text.hasPrefix("You allowed: change this access") == true)
    #expect(GrantFixtures.parsed(GrantFixtures.access(status: "denied")).record(bot: "PA", zone: .gmt)?.text.hasPrefix("You denied: change this access") == true)
  }

  @Test func aSecretFillNamesItsSecretSiteAndField() throws {
    guard case .secretFill(let fill) = GrantFixtures.parsed(GrantFixtures.fill()).content else { Issue.record("Expected a fill"); return }
    #expect(fill.title == "Fill “Council login” on council.example.org?" && fill.rows.map(\.words) == ["PA", "council_login", "council.example.org", "Password"])
    #expect(fill.words == "PA wants to fill your saved secret “council_login” into a field on council.example.org. The page receives the value; PA never sees it.")
    #expect(GrantFixtures.parsed(GrantFixtures.fill(status: "approved")).record(bot: "PA", zone: .gmt) == nil, "A one-time allow leaves nothing.")
  }

  @Test func aNarrowingAsksForTheWorkspaceAndFolderAndCanDeny() throws {
    let card = GrantFixtures.parsed(GrantFixtures.narrowing())
    guard case .narrow(let ask) = card.content else { Issue.record("Expected narrowing"); return }
    #expect(ask.words == "This adds a Deny rule for writing files for this bot only. It can’t grant access. You can remove it later in Settings → Safety." && ask.bot.name == "PA")
    #expect(card.initialEntry == "\ncouncil-tax" && card.draftKey == "narrow:g1:fn")
    var entry = NarrowEntry(entry: card.initialEntry)
    #expect(entry.folder == "council-tax" && !entry.isComplete)
    entry.workspace = "house\nhold"
    #expect(NarrowEntry(entry: entry.entry) == NarrowEntry(entry: "house hold\ncouncil-tax") && NarrowEntry(entry: entry.entry).isComplete)
    #expect(!card.accepts(.narrow(workspace: " ", folder: "x"), secret: nil))
    #expect(card.accepts(.policy(false), secret: nil))
    #expect(!card.accepts(.policy(true), secret: nil))

    let withWorkspace = try #require(DecisionCardSet.decode(GrantFixtures.data(
      [GrantFixtures.narrowing(["workspaceId": "docs"])],
      jobs: [["id": "j1", "botId": "pa", "input": ["workspaceId": "scratch"]], ["id": "j2", "botId": "pa", "input": ["workspaceId": "docs"]]]
    ))?.cards.first)
    guard case .narrow(let known) = withWorkspace.content else { Issue.record("Expected narrowing with workspace"); return }
    #expect(known.workspaceId == "docs" && known.knownWorkspaces == ["docs", "scratch"])
    #expect(withWorkspace.initialEntry == "docs\ncouncil-tax")

    let approved = try #require(GrantFixtures.parsed(GrantFixtures.narrowing(status: "applied")).record(bot: "PA", zone: .gmt, locale: Locale(identifier: "en_GB")))
    #expect(approved.text == "You allowed: add this folder rule · 22:13" && approved.settings == CardRecordLine.safety)
    let denied = try #require(GrantFixtures.parsed(GrantFixtures.narrowing(status: "denied")).record(bot: "PA", zone: .gmt, locale: Locale(identifier: "en_GB")))
    #expect(denied.text == "You denied: add this folder rule · 22:13" && denied.symbol == .denied)

    guard case .narrow(let plain) = GrantFixtures.parsed(GrantFixtures.narrowing(["question": nil, "path": nil])).content else { Issue.record("Expected narrowing"); return }
    #expect(plain.question == "Which folder should this stay inside?" && plain.path.isEmpty)
  }

  @Test func sharedBotOwnerOnlyCardsAreBlockedForNonOwners() throws {
    let sharedBots: [[String: Any]] = [["id": "pa", "name": "PA", "access": ["mine": false]]]
    for row in [GrantFixtures.access(), GrantFixtures.fill(), GrantFixtures.narrowing(), GrantFixtures.task(), GrantFixtures.reach()] {
      let card = try #require(DecisionCardSet.decode(GrantFixtures.data([row], bots: sharedBots))?.cards.first)
      #expect(card.isOwnerOnlyBlocked, "\(card.id)")
    }
  }

  @Test func whatTheAppCannotDescribeHandsOff() {
    let rows: [[String: Any]] = [
      GrantFixtures.access(["access": ["kind": "worker_shell", "workerId": "w1", "botId": "pa"]]), GrantFixtures.access(["preview": nil]), GrantFixtures.access(["standing": true]),
      GrantFixtures.access(["access": ["kind": "worker_file", "workerId": "w9", "workspaceId": "h", "action": "write", "botId": "pa"]]),
      GrantFixtures.access(["access": ["kind": "worker_file", "workerId": "w1", "workspaceId": "h", "action": "exec", "botId": "pa"]]),
      GrantFixtures.access(["access": ["kind": "worker_file", "workerId": "w1", "workspaceId": "h", "action": "read", "botId": "dev"]]),
      GrantFixtures.access(["access": ["kind": "worker_file", "workerId": "w1", "workspaceId": "h", "action": "read", "botId": "pa", "path": "/"]]),
      GrantFixtures.access(["access": ["kind": "cloud_budget", "minutes": "lots", "botId": "pa"]]),
      GrantFixtures.fill(["host": "*.example.org"]), GrantFixtures.fill(["credential": nil]), GrantFixtures.fill(["target": nil]), GrantFixtures.fill(["remember": true]),
      GrantFixtures.narrowing(["action": "delete"]), GrantFixtures.narrowing(["grant": true]), GrantFixtures.narrowing(["path": 4]),
    ]
    for row in rows {
      guard case .handOff = GrantFixtures.parsed(row).content else { Issue.record("Expected a hand-off for \(row)"); continue }
    }
  }
}
