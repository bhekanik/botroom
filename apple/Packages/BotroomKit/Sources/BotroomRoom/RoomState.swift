import BotroomFaces
import Foundation

public struct RoomRect: Equatable, Sendable {
  public var x0: Double
  public var x1: Double
  public var d0: Double
  public var d1: Double
  public var spot: String?

  public init(x0: Double, x1: Double, d0: Double, d1: Double, spot: String? = nil) {
    (self.x0, self.x1, self.d0, self.d1, self.spot) = (x0, x1, d0, d1, spot)
  }
}

public struct RoomPoint: Equatable, Sendable {
  public var x: Double
  public var d: Double
  public init(x: Double, d: Double) { (self.x, self.d) = (x, d) }
}

public enum SeatZone: String, CaseIterable, Sendable {
  case work, lounge, nook, edge
}

public struct Seat: Equatable, Sendable {
  public var x: Double
  public var d: Double
  public var row: Int
  public var raise: Double
  var point: RoomPoint { RoomPoint(x: x, d: d) }
}

public struct FurnitureRow: Equatable, Sendable {
  public var d: Double
  public var x0: Double
  public var x1: Double
  public var seats: Int
}

public struct RoomSpot: Equatable, Sendable {
  public var id: String
  public var pastime: Pastime
  public var x: Double
  public var d: Double
  public var dir: Int
  public var raise: Double
  var point: RoomPoint { RoomPoint(x: x, d: d) }
}

public struct SeatCounts: Equatable, Sendable {
  public var work = 0, lounge = 0, nook = 0, edge = 0
  public init(work: Int = 0, lounge: Int = 0, nook: Int = 0, edge: Int = 0) {
    (self.work, self.lounge, self.nook, self.edge) = (work, lounge, nook, edge)
  }
  public subscript(zone: SeatZone) -> Int {
    get {
      switch zone { case .work: work; case .lounge: lounge; case .nook: nook; case .edge: edge }
    }
    set {
      switch zone { case .work: work = newValue; case .lounge: lounge = newValue; case .nook: nook = newValue; case .edge: edge = newValue }
    }
  }
}

public struct Arrangement: Equatable, Sendable {
  public var seats: [SeatZone: [Seat]]
  public var rows: [SeatZone: [FurnitureRow]]
  public var blocked: [RoomRect]
  public var spots: [RoomSpot]
  public var lamp: RoomPoint?

  func seat(_ zone: SeatZone, _ index: Int) -> Seat? {
    let list = seats[zone] ?? []
    return index >= 0 && index < list.count ? list[index] : nil
  }
}

public struct RoomBotInput: Equatable, Sendable {
  public var id: String
  public var state: ActivityState
  public var with: String?
  public init(id: String, state: ActivityState, with: String? = nil) { (self.id, self.state, self.with) = (id, state, with) }
}

public enum RoomGaze: String, Sendable {
  case travel, viewer, side, work, up, down
}

public struct RoomBotPose: Equatable, Sendable {
  public var id: String
  public var state: ActivityState
  public var behaviour: RoomBehaviour
  public var x: Double
  public var d: Double
  public var lift: Double
  public var sx: Double
  public var sy: Double
  public var dir: Int
  public var look: RoomGaze
  public var moving: Bool
  public var settled: Bool
  public var partner: String?
  public var seat: (zone: SeatZone, seat: Seat)?
  public var pastime: ActivityKind?
  public var raise: Double

  public static func == (a: RoomBotPose, b: RoomBotPose) -> Bool {
    a.id == b.id && a.state == b.state && a.x == b.x && a.d == b.d && a.lift == b.lift && a.sx == b.sx && a.sy == b.sy
      && a.dir == b.dir && a.look == b.look && a.moving == b.moving && a.settled == b.settled && a.partner == b.partner
      && a.seat?.zone == b.seat?.zone && a.seat?.seat == b.seat?.seat && a.pastime == b.pastime && a.raise == b.raise
  }
}

public struct RoomHop: Equatable, Sendable {
  public var from: RoomPoint
  public var to: RoomPoint
  public var start: Double
  public var dur: Double
}

public enum ActivityKind: Equatable, Sendable {
  case pastime(Pastime)
  case lamp

  public var name: String {
    switch self {
    case .pastime(let p): p.rawValue
    case .lamp: "lamp"
    }
  }
}

public final class RoomActivity {
  public var kind: ActivityKind
  public var spot: String?
  public var at: RoomPoint
  public var host: String?
  public var dur: Double
  public var since: Double
  public var until: Double
  public var giveUpAt: Double

  public init(kind: ActivityKind, spot: String?, at: RoomPoint, host: String?, dur: Double, since: Double, until: Double, giveUpAt: Double) {
    (self.kind, self.spot, self.at, self.host, self.dur) = (kind, spot, at, host, dur)
    (self.since, self.until, self.giveUpAt) = (since, until, giveUpAt)
  }

  var isChat: Bool { kind == .pastime(.chat) }
}

public final class RoomRoute {
  public var goal: RoomPoint
  public var points: [RoomPoint]
  public var next: Int
  public init(goal: RoomPoint, points: [RoomPoint], next: Int) { (self.goal, self.points, self.next) = (goal, points, next) }
}

public struct RoomWalk: Equatable, Sendable {
  public var goal: RoomPoint
  public var hops: Int
}

public struct RoomProgress: Equatable, Sendable {
  public var goal: RoomPoint
  public var best: Double
  public var at: Double
}

public struct RoomMakeWay: Equatable, Sendable {
  public var `for`: String
  public var at: RoomPoint
  public var until: Double
}

public struct SeatRef: Equatable, Sendable {
  public var zone: SeatZone
  public var index: Int
}

public final class RoomBody {
  public let id: String
  public var random: Mulberry32
  public var state: ActivityState
  public var with: String?
  public var since: Double
  public var x: Double
  public var d: Double
  public var dir: Int
  public var hop: RoomHop?
  public var landed: Double
  public var anchor: RoomPoint?
  public var pastime: RoomActivity?
  public var lastPastime: Pastime?
  public var departAt: Double
  public var walk: RoomWalk?
  public var seat: SeatRef?
  public var blockedSince: Double?
  public var retryAt: Double
  public var route: RoomRoute?
  public var progress: RoomProgress?
  public var makeWay: RoomMakeWay?

  public init(id: String, random: Mulberry32, state: ActivityState, with: String?, since: Double, x: Double, d: Double, dir: Int) {
    self.id = id
    self.random = random
    self.state = state
    self.with = with
    self.since = since
    self.x = x
    self.d = d
    self.dir = dir
    landed = -.infinity
    departAt = -.infinity
    retryAt = -.infinity
  }

  public func rand() -> Double { random.next() }
  var point: RoomPoint { RoomPoint(x: x, d: d) }

  func isChatting(with host: String) -> Bool { pastime?.isChat == true && pastime?.host == host }
}

public struct RoomLights: Equatable, Sendable {
  public var want: Bool
  public var on: Bool
  public var since: Double
}

public final class RoomWorld {
  public var layout: RoomLayout
  public private(set) var bodies: [RoomBody] = []
  private var table: [String: RoomBody] = [:]
  public var still: Bool
  public var goals = OrderedPoints()
  public var arrangement: Arrangement
  public var arrangedFor: (layout: RoomLayout, key: String)
  public var opening = false
  public var lights: RoomLights

  public init(layout: RoomLayout, still: Bool, lights: RoomLights) {
    self.layout = layout
    self.still = still
    self.lights = lights
    arrangement = layout.arrange(SeatCounts())
    arrangedFor = (layout, "")
  }

  public func body(_ id: String) -> RoomBody? { table[id] }
  public func has(_ id: String) -> Bool { table[id] != nil }

  public func insert(_ body: RoomBody) {
    if let index = bodies.firstIndex(where: { $0.id == body.id }) { bodies[index] = body } else { bodies.append(body) }
    table[body.id] = body
  }

  public func remove(_ id: String) {
    guard table.removeValue(forKey: id) != nil else { return }
    bodies.removeAll { $0.id == id }
  }
}

public struct OrderedPoints: Sendable {
  public private(set) var keys: [String] = []
  private var values: [String: RoomPoint] = [:]
  public init() {}

  public subscript(id: String) -> RoomPoint? {
    get { values[id] }
    set {
      if let newValue {
        if values[id] == nil { keys.append(id) }
        values[id] = newValue
      } else if values.removeValue(forKey: id) != nil {
        keys.removeAll { $0 == id }
      }
    }
  }

  public var entries: [(id: String, point: RoomPoint)] { keys.map { ($0, values[$0]!) } }
}

public enum RoomConstants {
  public static let hop = 0.045
  public static let hopMs = 560.0
  public static let restMs = 210.0
  public static let landMs = 150.0
  public static let arrived = 0.004
  public static let pauseMs = 600.0
  public static let clearance = 0.72
  public static let hitRadius = 0.34
  public static let giveUpMs = 60_000.0
  public static let retryMs = 220.0
  public static let yieldAfterMs = 1200.0
  public static let stallMs = 3500.0
  public static let makeWayMs = 8000.0
}

func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }
func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

func distance(_ layout: RoomLayout, _ a: RoomPoint, _ b: RoomPoint) -> Double {
  JS.hypot(a.x - b.x, (a.d - b.d) * layout.aspect)
}

func segmentDistance(_ layout: RoomLayout, _ p: RoomPoint, _ a: RoomPoint, _ b: RoomPoint) -> Double {
  let k = layout.aspect
  let ax = a.x, ay = a.d * k, bx = b.x, by = b.d * k, px = p.x, py = p.d * k
  let dx = bx - ax, dy = by - ay
  let len = dx * dx + dy * dy
  let t = len == 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / len, 0, 1)
  return JS.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

func inRect(_ rect: RoomRect, _ p: RoomPoint, _ marginX: Double = 0, _ marginD: Double = 0) -> Bool {
  p.x > rect.x0 - marginX && p.x < rect.x1 + marginX && p.d > rect.d0 - marginD && p.d < rect.d1 + marginD
}

func blockedAt(_ world: RoomWorld, _ p: RoomPoint, _ margin: Double, _ selfBody: RoomBody? = nil) -> Bool {
  let k = world.layout.aspect
  return world.arrangement.blocked.contains { rect in inRect(rect, p, margin, margin / k) && !passable(rect, selfBody) }
}

func passable(_ rect: RoomRect, _ selfBody: RoomBody?) -> Bool {
  guard let selfBody else { return false }
  return (rect.spot != nil && selfBody.pastime?.spot == rect.spot) || inRect(rect, selfBody.point)
}

func freeSpot(_ world: RoomWorld, _ rect: RoomRect, _ rand: () -> Double, _ selfId: String? = nil) -> RoomPoint {
  let gap = world.layout.gap
  var best: RoomPoint?
  var bestRoom = -Double.infinity
  for _ in 0..<30 {
    let x = lerp(rect.x0, rect.x1, rand())
    let p = RoomPoint(x: x, d: lerp(rect.d0, rect.d1, rand()))
    if blockedAt(world, p, gap * 0.6) { continue }
    let room = roomAt(world, p, selfId)
    if room > bestRoom {
      best = p
      bestRoom = room
    }
    if room >= gap * 1.6 { break }
  }
  return best ?? RoomPoint(x: (rect.x0 + rect.x1) / 2, d: (rect.d0 + rect.d1) / 2)
}

func roomAt(_ world: RoomWorld, _ p: RoomPoint, _ selfId: String? = nil) -> Double {
  var room = Double.infinity
  for other in world.bodies {
    if other.id == selfId { continue }
    room = min(room, distance(world.layout, p, world.goals[other.id] ?? other.point), distance(world.layout, p, other.point))
  }
  for zone in SeatZone.allCases {
    for seat in world.arrangement.seats[zone] ?? [] { room = min(room, distance(world.layout, p, seat.point) * 1.2) }
  }
  for spot in world.arrangement.spots { room = min(room, distance(world.layout, p, spot.point) * 1.2) }
  return room
}

func guestsOf(_ world: RoomWorld, _ host: String) -> [RoomBody] {
  world.bodies.filter { $0.isChatting(with: host) && $0.id != host }.sorted { JS.localeCompare($0.id, $1.id) < 0 }
}

func seated(_ world: RoomWorld, _ body: RoomBody) -> Bool {
  guard let seat = body.seat else { return false }
  return world.arrangement.seat(seat.zone, seat.index) != nil
}

func nearestOpen(_ world: RoomWorld, _ target: RoomPoint, _ selfId: String) -> RoomPoint? {
  let layout = world.layout
  let f = layout.floor
  let step = layout.gap / 2
  var best: RoomPoint?
  var bestFar = Double.infinity
  var x = f.x0
  while x <= f.x1 {
    var d = f.d0
    while d <= f.d1 {
      let p = RoomPoint(x: x, d: d)
      let far = distance(layout, p, target)
      if !(far >= bestFar || blockedAt(world, p, layout.gap * 0.6)), roomAt(world, p, selfId) >= layout.gap {
        best = p
        bestFar = far
      }
      d += step / layout.aspect
    }
    x += step
  }
  return best
}
