import Foundation
import Testing
@testable import BotroomCore

@Suite struct ComputerBarTests {
  private func status(_ extra: String) throws -> BotComputerStatus {
    try JSONDecoder().decode(BotComputerStatus.self, from: Data(#"{"state":"running"\#(extra)}"#.utf8))
  }

  @Test func aHiddenComputerBarComesBackOnlyForSomethingNew() throws {
    let idle = try status(#","inUse":false"#)
    let working = try status(#","inUse":true"#)
    let asks = try status(#","inUse":true,"needsYou":true,"needsReason":"Sign in""#)
    let asksAgain = try status(#","inUse":true,"needsYou":true,"needsReason":"Enter the code""#)
    let held = try status(#","inUse":true,"controlledBy":"you""#)
    #expect(BotComputerStatus.showsBarAgain(from: working, to: nil))
    #expect(BotComputerStatus.showsBarAgain(from: working, to: idle))
    #expect(BotComputerStatus.showsBarAgain(from: working, to: asks))
    #expect(BotComputerStatus.showsBarAgain(from: asks, to: asksAgain))
    #expect(BotComputerStatus.showsBarAgain(from: asks, to: held))
    #expect(!BotComputerStatus.showsBarAgain(from: asks, to: asks))
    #expect(!BotComputerStatus.showsBarAgain(from: asks, to: working))
  }
}
