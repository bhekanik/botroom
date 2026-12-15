import SwiftUI
import Testing
@testable import BotroomCore
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor
@Suite struct PersonBubbleStyleTests {
  @Test func botAccentUsesBotColorAndNeutralUsesChrome() {
    let bot = RosterBot(id: "b1", name: "SkyBot", face: FaceRecord(v: 1, body: "blob", color: "sky", eyes: "pill", eyeScale: 1))
    let tinted = PersonBubbleStyle.resolve(bot: bot, accent: .bot, scheme: .dark)
    let neutral = PersonBubbleStyle.resolve(bot: bot, accent: .neutral, scheme: .dark)
    let multiBotGroup = PersonBubbleStyle.resolve(bot: nil, accent: .bot, scheme: .dark)
    #expect(tinted.tinted)
    #expect(tinted.edge == nil)
    #expect(!neutral.tinted)
    #expect(neutral.edge == nil)
    #expect(!multiBotGroup.tinted)
    #expect(multiBotGroup.edge == nil)
  }

  @Test func lightBrightBubblesAddHairlineEdgeInLightModeOnly() {
    for color in ["ivory", "amber"] {
      let bot = RosterBot(id: "b-\(color)", name: color, face: FaceRecord(v: 1, body: "blob", color: color, eyes: "pill", eyeScale: 1))
      let light = PersonBubbleStyle.resolve(bot: bot, accent: .bot, scheme: .light)
      let dark = PersonBubbleStyle.resolve(bot: bot, accent: .bot, scheme: .dark)
      #expect(light.tinted)
      #expect(light.edge != nil)
      #expect(dark.tinted)
      #expect(dark.edge == nil)
    }
  }
}
