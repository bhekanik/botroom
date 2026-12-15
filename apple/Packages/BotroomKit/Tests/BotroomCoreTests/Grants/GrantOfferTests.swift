import Foundation
import Testing
@testable import BotroomCore

@Suite struct GrantOfferTests {
  @Test func theSheetShowsEveryBoundTheServerOffered() throws {
    let read = try #require(GrantOffer(GrantFixtures.offer(scope: ["hosts": ["api.example.com"], "methods": ["GET", "HEAD"], "pathPrefix": "/v1/", "allowQuery": true, "tools": ["web_read"]])))
    #expect(read.to == "api.example.com" && read.sinkWords == "Read" && read.dataWords == "Private data" && read.crossing == "read from api.example.com")
    #expect(read.limits.map { "\($0.name): \($0.words)" } == ["Method: GET, HEAD", "Path: /v1/", "Address: Any query is allowed", "Tool: web_read"])
    #expect(read.preview == "A GET/HEAD request to api.example.com, including everything in its address." && read.leaves == "A web request to api.example.com")
    #expect(read.expiries == [.days30, .days90] && read.defaultExpiry == .days90)

    let mail = try #require(GrantOffer(GrantFixtures.offer(["sink": "net.send", "expiry": "30d"], scope: GrantFixtures.sendScope)))
    #expect(mail.sinkWords == "Send email" && mail.leaves == "1 email to sam@example.com" && mail.limits.isEmpty && mail.defaultExpiry == .days30)
    #expect(mail.preview == "An email to sam@example.com, with what this command puts in it.")

    let both = try #require(GrantOffer(GrantFixtures.offer(["sink": "net.send"], scope: ["recipients": ["sam@example.com"], "hosts": ["api.example.com"], "methods": ["POST"], "maxBytes": 12_000])))
    #expect(both.to == "sam@example.com, api.example.com" && both.limits.map(\.words) == ["POST", "At most 12,000 bytes"] && both.leaves.contains("and a web request to api.example.com"))
  }

  @Test func anyGrantTheServerOffersMayLastUntilItIsRevoked() throws {
    #expect(try #require(GrantOffer(GrantFixtures.offer(["dataClass": "public", "expiries": ["30d", "90d", "none"]]))).expiries == [.days30, .days90, .untilRevoked])
    #expect(try #require(GrantOffer(GrantFixtures.offer(["expiries": ["30d", "90d", "none"]]))).expiries == [.days30, .days90, .untilRevoked])
    let send = try #require(GrantOffer(GrantFixtures.offer(["sink": "net.send", "dataClass": "public", "expiry": "none", "expiries": ["none", "30d"]], scope: GrantFixtures.sendScope)))
    #expect(send.expiries == [.untilRevoked, .days30] && send.defaultExpiry == .untilRevoked)
  }

  @Test func anOfferTheAppCannotDescribeIsNotAnOffer() {
    let hosts: [[String]] = [["*.example.com"], ["*"], ["api.example.com", "api.example.com"], ["API.example.com"], ["localhost"], ["api.example.com\n"], ["a.example.com", "b.example.com", "c.example.com", "d.example.com"], []]
    var bad = hosts.map { GrantFixtures.offer(scope: ["hosts": $0, "methods": ["GET", "HEAD"]]) }
    for recipient in ["*@example.com", "sam", "sam@exam\u{202E}ple.com", "sam @example.com", "*"] {
      bad.append(GrantFixtures.offer(["sink": "net.send"], scope: ["recipients": [recipient]]))
    }
    bad += [
      GrantFixtures.offer(["sink": "net.any"]), GrantFixtures.offer(["sink": nil]), GrantFixtures.offer(["dataClass": "secret"]), GrantFixtures.offer(["dataClass": nil]),
      GrantFixtures.offer(["expiries": ["30d", "forever"]]), GrantFixtures.offer(["expiry": "365d"]), GrantFixtures.offer(["allBots": true]),
      GrantFixtures.offer(scope: ["hosts": ["api.example.com"], "methods": ["GET", "HEAD"], "workItem": "run"]),
      GrantFixtures.offer(scope: ["hosts": ["api.example.com"], "methods": ["GET", "HEAD"], "address": "https://api.example.com/?q=1"]),
      GrantFixtures.offer(scope: ["hosts": ["api.example.com"], "methods": ["GET", "DELETE"]]), GrantFixtures.offer(scope: ["hosts": ["api.example.com"]]),
      GrantFixtures.offer(scope: ["hosts": ["api.example.com"], "methods": ["GET"], "pathPrefix": "v1"]), GrantFixtures.offer(scope: ["hosts": ["api.example.com"], "methods": ["GET"], "allowQuery": "yes"]),
      GrantFixtures.offer(scope: ["hosts": "api.example.com", "methods": ["GET"]]), GrantFixtures.offer(["sink": "net.send"], scope: ["hosts": ["api.example.com"], "methods": ["GET"]]),
    ]
    for offer in bad { #expect(GrantOffer(offer) == nil, "\(offer)") }
  }

  @Test func aCardWithAnOfferTheAppCannotDescribeHandsOff() {
    let wild = GrantFixtures.offer(scope: ["hosts": ["*.example.com"], "methods": ["GET", "HEAD"]])
    for row in [GrantFixtures.shell(offer: wild), GrantFixtures.reach(offer: wild), GrantFixtures.reach(offer: nil), GrantFixtures.reach(bot: nil), GrantFixtures.reach(bot: "unknown")] {
      guard case .handOff = GrantFixtures.parsed(row).content else { Issue.record("Expected a hand-off for \(row)"); continue }
    }
  }

  @Test func onlyTheBotsOwnerMayGrantAndOnlyForTheBotTheServerNamed() throws {
    let grant = try #require(GrantFixtures.parsed(GrantFixtures.shell()).grantOffer)
    #expect(grant.bot == TrustBot(id: "pa", name: "PA", mine: true) && grant.crossing == "Read")
    func offered(_ row: [String: Any], bots: [[String: Any]] = GrantFixtures.bots, chats: [[String: Any]] = GrantFixtures.chats, jobs: [[String: Any]] = GrantFixtures.jobs) -> Bool {
      DecisionCardSet.decode(GrantFixtures.data([row], bots: bots, chats: chats, jobs: jobs))!.cards[0].grantOffer != nil
    }
    #expect(!offered(GrantFixtures.shell(), jobs: []), "A job the app cannot see names no bot.")
    #expect(!offered(GrantFixtures.shell(), jobs: [["id": "j1", "botId": "dev"]]), "Another bot's job.")
    #expect(!offered(GrantFixtures.shell(), bots: [["id": "pa", "name": "PA", "access": ["mine": false]]]))
    #expect(!offered(GrantFixtures.shell(), bots: [["id": "pa", "name": "PA", "access": [String: Any]()]]))
    #expect(!offered(GrantFixtures.shell(changes: ["computer": ["id": "w9", "name": "Elsewhere"], "input": ["kind": "shell", "command": "ls", "workerId": "w9"]])))
    #expect(!offered(GrantFixtures.shell(offer: GrantFixtures.offer(["expiry": nil, "expiries": [String]()]))))
    #expect(offered(GrantFixtures.reach()) && !offered(GrantFixtures.reach(), chats: [["id": "c1", "botId": "dev"]]))
    #expect(!offered(GrantFixtures.reach(), bots: [["id": "pa", "name": "PA", "access": ["mine": false]]]))
    let typed = GrantFixtures.offer(scope: ["hosts": ["home.example.com"], "methods": ["GET", "POST"], "tools": ["home_assistant"]])
    #expect(!offered(GrantFixtures.reach(offer: typed, grantOnly: false)), "The web offers no grant for a typed POST read.")
  }

  @Test func aNarrowedToolGrantUsesItsOwnWords() throws {
    let card = GrantFixtures.parsed(GrantFixtures.reach(grantOnly: false, grant: "Control lights"))
    #expect(try #require(card.grantOffer).crossing == "Control lights")
    let settled = GrantFixtures.parsed(GrantFixtures.reach(status: "approved", granted: GrantFixtures.grantMade(1_700_000_000_000 + 30 * GrantFixtures.day), grant: "Control lights"))
    #expect(settled.record(bot: "PA", zone: .gmt)?.text == "You gave PA access to control lights at api.example.com for 30 days")
  }
}
