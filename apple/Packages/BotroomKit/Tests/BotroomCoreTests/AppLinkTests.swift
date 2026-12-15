import Foundation
import Testing
@testable import BotroomCore

@Suite struct AppLinkTests {
  private let address = try! BotroomAddress.parse("https://room.example.com")
  private func link(_ text: String) -> AppLink? { URL(string: text).flatMap { AppLink($0, at: address) } }

  @Test func aLinkTheAppCopiesOpensItsMessage() throws {
    let copied = MessageLink.url(address, botId: "a b", chatId: "10.0", receivedId: 41)
    #expect(link(copied) == .conversation(botId: "a b", chatId: "10.0", anchor: .received(41), panel: nil))
    #expect(link(MessageLink.url(address, botId: "pa", chatId: "c", receivedId: nil)) == .conversation(botId: "pa", chatId: "c", anchor: nil, panel: nil))
    #expect(link("https://room.example.com/b/pa/c/c?card=policy-9") == .conversation(botId: "pa", chatId: "c", anchor: .card("policy-9"), panel: nil))
    #expect(link("https://room.example.com/b/pa/c/c?at=entry-reply-3") == .conversation(botId: "pa", chatId: "c", anchor: .journal("reply-3"), panel: nil))
    #expect(link("https://room.example.com/b/pa?panel=memory") == .conversation(botId: "pa", chatId: nil, anchor: nil, panel: "memory"))
    #expect(link("https://room.example.com/g/g1?card=m4") == .group(id: "g1", entry: "m4"))
  }

  @Test(arguments: ["https://evil.example.com/b/pa/c/c", "http://room.example.com/b/pa/c/c", "https://room.example.com:8443/b/pa", "https://u:p@room.example.com/b/pa",
                    "https://room.example.com/g/new", "https://room.example.com/needs-you", "https://room.example.com/b/pa/x/c", "https://room.example.com/?settings=models", "https://room.example.com/p/0123"])
  func everythingElseKeepsItsOwnPlace(_ text: String) { #expect(link(text) == nil) }

  @Test func aLinkToAnotherConversationDoesNotOpenHere() throws {
    let here = try #require(link("https://room.example.com/b/pa/c/c1"))
    #expect(here.opensHere(bots: ["pa"], chatIds: ["pa": "c1"], groups: []))
    #expect(!here.opensHere(bots: ["pa"], chatIds: ["pa": "c2"], groups: []) && !here.opensHere(bots: [], chatIds: [:], groups: []))
    #expect(!AppLink.group(id: "g1", entry: nil).opensHere(bots: [], chatIds: [:], groups: ["g2"]))
  }
}
