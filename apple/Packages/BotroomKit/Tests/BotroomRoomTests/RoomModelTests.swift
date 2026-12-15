import BotroomFaces
import Foundation
import SwiftUI
import Testing
@testable import BotroomRoom

@Suite struct RoomModelTests {
  static func bots(_ count: Int) -> [RoomBot] {
    (0..<count).map { i in
      RoomBot(id: "bot-\(i)", name: "Bot \(i)", face: FaceSeed.face(for: "bot-\(i)"), state: [.idle, .idle, .working, .needsYou, .idle, .waiting, .dreaming, .idle, .thinking, .idle][i % 10],
              label: "Label \(i)")
    }
  }

  static func measure(_ kind: BubbleKind, _ text: String) -> CGSize { CGSize(width: 22 + Double(text.count) * 7, height: 30) }

  @Test func aStillRoomRestsEveryBotAtItsPlaceAndAsksForNoFrames() {
    let model = RoomModel()
    let frame = model.frame(now: 1000, size: SceneSize(w: 402, h: 350), bots: Self.bots(10), still: true, lamps: false, measure: Self.measure)
    #expect(frame.sprites.count == 10)
    #expect(frame.sprites.allSatisfy { $0.hop == 0 })
    #expect(model.nextDue(after: 1000, frameMs: 1000 / 60) == nil)
    let later = model.frame(now: 60_000, size: SceneSize(w: 402, h: 350), bots: Self.bots(10), still: true, lamps: false, measure: Self.measure)
    #expect(later.sprites.map(\.px) == frame.sprites.map(\.px))
  }

  @Test func aLiveRoomAsksForItsSecondFrameBeforeItHasDrawnItsFirst() throws {
    let start = Date(timeIntervalSinceReferenceDate: 800_000_000)
    var entries = RoomSchedule(model: RoomModel(), frameMs: 1000 / 60, frozen: false, revision: 0).entries(from: start, mode: .normal)
    let first = entries.next()
    let next = entries.next()
    #expect(first == start)
    let second = try #require(next, "A live room that has not drawn yet must still ask for a next frame")
    #expect(second > start)
  }

  @Test func aStateChangeWalksTheBotToItsDesk() {
    let model = RoomModel()
    var bots = Self.bots(10)
    _ = model.frame(now: 1000, size: SceneSize(w: 402, h: 350), bots: bots, still: false, lamps: false, measure: Self.measure)
    bots[0].state = .working
    var t = 1000.0
    var laptop = false
    while t < 40_000 {
      t += 1000 / 60
      let frame = model.frame(now: t, size: SceneSize(w: 402, h: 350), bots: bots, still: false, lamps: false, measure: Self.measure)
      if frame.sprites.first(where: { $0.bot.id == "bot-0" })?.laptop != nil { laptop = true; break }
    }
    #expect(laptop, "bot-0 never sat down at a desk with its laptop")
  }

  @Test func aNeedsYouBotKeepsItsSpeechBubble() {
    let model = RoomModel()
    let frame = model.frame(now: 1000, size: SceneSize(w: 402, h: 350), bots: Self.bots(10), still: false, lamps: false, measure: Self.measure)
    let speech = frame.bubbles.first { $0.bot.id == "bot-3" }
    #expect(speech?.kind == .speech && speech?.placed.mode != .hidden)
  }

  @Test func everyLookDrawsItsSetAtEverySize() {
    for look in RoomLook.allCases {
      for size in [SceneSize(w: 402, h: 300), SceneSize(w: 402, h: 350), SceneSize(w: 960, h: 600), SceneSize(w: 1440, h: 900)] {
        let arrangement = RoomLayout(size).arrange(SeatCounts(work: 3, lounge: 2, nook: 1, edge: 1))
        for phase in SkyPhase.allCases {
          let sky = Sky(phase: phase, light: phase == .night ? 0 : 1, disc: phase == .night ? .moon : .sun, discX: 0.5, discY: 0.4, lamps: phase == .night)
          let shapes = RoomSet.shapes(size, arrangement, RoomLight(look: look, sky: sky, dark: false, lightsOn: sky.lamps))
          #expect(shapes.count > 40)
          #expect(shapes.allSatisfy { $0.rect.width >= 0 && $0.rect.height >= 0 && $0.rect.origin.x.isFinite })
        }
      }
    }
  }

  @Test func theRoomCostsLittlePerFrame() {
    let model = RoomModel()
    let bots = Self.bots(10)
    var t = 1000.0
    _ = model.frame(now: t, size: SceneSize(w: 402, h: 350), bots: bots, still: false, lamps: false, measure: Self.measure)
    let clock = ContinuousClock()
    var frames = 0
    let spent = clock.measure {
      while t < 61_000 {
        t += 1000 / 60
        _ = model.frame(now: t, size: SceneSize(w: 402, h: 350), bots: bots, still: false, lamps: false, measure: Self.measure)
        frames += 1
      }
    }
    let perFrame = Double(spent.components.attoseconds) / 1e15 / Double(frames) + Double(spent.components.seconds) * 1000 / Double(frames)
    print("BotroomRoom cost: \(frames) frames of ten bots at 402x350 in \(spent), \(perFrame) ms per frame")
    #expect(perFrame < 5)
  }
}
