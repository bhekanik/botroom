import BotroomFaces
import Foundation

public struct RoomBot: Equatable, Identifiable, Sendable {
  public var id: String
  public var name: String
  public var face: FaceSpec
  public var state: ActivityState
  public var label: String
  public var with: String?

  public init(id: String, name: String, face: FaceSpec, state: ActivityState, label: String, with: String? = nil) {
    (self.id, self.name, self.face, self.state, self.label, self.with) = (id, name, face, state, label, with)
  }

  public var accessibilityLabel: String { "\(name), \(label.isEmpty ? "Free" : label)" }
}

public struct RoomSprite: Equatable, Sendable {
  public var bot: RoomBot
  public var px: Double
  public var feet: Double
  public var scale: Double
  public var z: Int
  public var hop: Double
  public var sx: Double
  public var sy: Double
  public var flip: Bool
  public var look: RoomGaze
  public var prop: Pastime?
  public var laptop: SceneBox?
  public var dim: Bool
}

public struct RoomBubble: Equatable, Sendable {
  public var bot: RoomBot
  public var kind: BubbleKind
  public var text: String
  public var placed: PlacedBubble
}

public struct RoomFrame: Equatable, Sendable {
  public var size: SceneSize
  public var base: Double
  public var sprites: [RoomSprite]
  public var bubbles: [RoomBubble]
  public var arrangement: Arrangement
  public var lightsOn: Bool
  public var attention: Bool
}

public final class RoomModel {
  public private(set) var world: RoomWorld?
  private var inputs: [RoomBotInput] = []
  private var size: SceneSize?
  private var still = false
  private var lamps: Bool?
  public private(set) var lastNow = 0.0
  public private(set) var attention = false

  public init() {}

  public func frame(now: Double, size: SceneSize, bots: [RoomBot], still: Bool, lamps: Bool, measure: (BubbleKind, String) -> CGSize) -> RoomFrame {
    let ids = Set(bots.map(\.id))
    let next = bots.map { bot in RoomBotInput(id: bot.id, state: bot.state, with: bot.with.flatMap { ids.contains($0) && $0 != bot.id ? $0 : nil }) }
    let t = max(now, lastNow)
    lastNow = t
    if let world {
      if next != inputs || size != self.size || still != self.still {
        world.layout = RoomLayout(size)
        world.still = still
        RoomSim.syncBots(world, next, now: t)
        RoomSim.step(world, t)
      }
      if lamps != self.lamps { RoomLamp.setLights(world, want: lamps, now: t) }
    } else {
      world = RoomSim.createWorld(RoomLayout(size), next, now: t, still: still, lights: lamps)
    }
    inputs = next
    self.size = size
    self.still = still
    self.lamps = lamps
    let world = world!
    RoomSim.step(world, t)
    return render(world, t, size, bots, measure)
  }

  func render(_ world: RoomWorld, _ t: Double, _ size: SceneSize, _ bots: [RoomBot], _ measure: (BubbleKind, String) -> CGSize) -> RoomFrame {
    let base = Room.botSize(size)
    let byId = Dictionary(uniqueKeysWithValues: bots.map { ($0.id, $0) })
    var sprites: [RoomSprite] = []
    var requests: [BubbleRequest] = []
    var heads: [HeadBox] = []
    var texts: [String: (RoomBot, String)] = [:]
    var attention = false
    for pose in RoomSim.poses(world, t) {
      guard let bot = byId[pose.id] else { continue }
      let proj = Room.project(pose.x, pose.d, size)
      let drawn = base * proj.scale
      let feet = proj.py - pose.raise * drawn
      let hopPx = drawn * 0.55
      let headTop = feet - drawn * 0.86 - pose.lift * hopPx
      heads.append(HeadBox(id: pose.id, left: proj.px - drawn * 0.38, top: headTop, right: proj.px + drawn * 0.38, bottom: feet - drawn * 0.12 - pose.lift * hopPx))
      var laptop: SceneBox?
      if let seat = pose.seat, seat.zone == .work, pose.behaviour.laptop, pose.partner == nil {
        laptop = Room.laptop(at: Projection(px: proj.px, py: feet, scale: proj.scale, z: proj.z), drawn: drawn, size: size, seat: seat.seat)
      }
      let prop: Pastime? = switch pose.pastime {
      case .pastime(.read): .read
      case .pastime(.tea): .tea
      case .pastime(.chat): .chat
      default: nil
      }
      sprites.append(RoomSprite(bot: bot, px: proj.px, feet: feet, scale: proj.scale, z: proj.z, hop: pose.lift * hopPx, sx: pose.sx, sy: pose.sy,
                                flip: pose.dir < 0, look: pose.look, prop: prop, laptop: laptop, dim: pose.behaviour.dim))
      if let kind = RoomBehaviour.bubbleKind(state: bot.state, with: bot.with, settled: pose.settled) {
        let text = RoomBehaviour.bubbleText(bot.state, label: bot.label)
        let measured = measure(kind, text)
        texts[bot.id] = (bot, text)
        requests.append(BubbleRequest(id: bot.id, kind: kind, priority: RoomBehaviour.bubblePriority[kind]!,
                                      anchorX: proj.px + (kind == .wait || kind == .sleep ? drawn * 0.34 : 0), headY: headTop, drawn: drawn,
                                      width: measured.width, height: measured.height))
      }
      if pose.behaviour.attention && pose.settled { attention = true }
    }
    let bubbles = BubbleLayout.place(requests, size: size, faces: heads).compactMap { placed -> RoomBubble? in
      guard placed.mode != .hidden, let entry = texts[placed.request.id] else { return nil }
      return RoomBubble(bot: entry.0, kind: placed.request.kind, text: entry.1, placed: placed)
    }
    self.attention = attention
    return RoomFrame(size: size, base: base, sprites: sprites, bubbles: bubbles, arrangement: world.arrangement, lightsOn: world.lights.on, attention: attention)
  }

  public func nextDue(after now: Double, frameMs: Double) -> Double? {
    guard let world else { return now + frameMs }
    guard !world.still else { return nil }
    let t = max(now, lastNow)
    let wake = RoomSim.nextWake(world, t) - t
    if wake <= 0 { return now + frameMs }
    if attention { return now + min(wake, 33) }
    return now + min(wake, 5000)
  }
}
