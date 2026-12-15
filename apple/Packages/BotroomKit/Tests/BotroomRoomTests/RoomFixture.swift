import BotroomFaces
import Foundation
import Testing
@testable import BotroomRoom

indirect enum Value: CustomStringConvertible {
  case num(Double), bool(Bool), str(String), null, arr([Value]), obj([String: Value])

  init(json any: Any?) {
    switch any {
    case nil, is NSNull: self = .null
    case let n as NSNumber where CFGetTypeID(n) == CFBooleanGetTypeID(): self = .bool(n.boolValue)
    case let n as NSNumber: self = .num(n.doubleValue)
    case "Infinity" as String: self = .num(.infinity)
    case "-Infinity" as String: self = .num(-.infinity)
    case let s as String: self = .str(s)
    case let a as [Any]: self = .arr(a.map { Value(json: $0) })
    case let o as [String: Any]: self = .obj(o.mapValues { Value(json: $0) })
    default: self = .null
    }
  }

  var description: String {
    switch self {
    case .num(let n): "\(n)"
    case .bool(let b): "\(b)"
    case .str(let s): "\"\(s)\""
    case .null: "null"
    case .arr(let a): "[\(a.map(\.description).joined(separator: ","))]"
    case .obj(let o): "{\(o.keys.sorted().map { "\($0):\(o[$0]!)" }.joined(separator: ","))}"
    }
  }

  subscript(key: String) -> Value {
    if case .obj(let o) = self { return o[key] ?? .null }
    return .null
  }

  var double: Double { if case .num(let n) = self { return n }; return .nan }
  var int: Int { Int(double) }
  var string: String? { if case .str(let s) = self { return s }; return nil }
  var bool: Bool { if case .bool(let b) = self { return b }; return false }
  var array: [Value] { if case .arr(let a) = self { return a }; return [] }
  var isNull: Bool { if case .null = self { return true }; return false }
  var point: RoomPoint? { array.count == 2 ? RoomPoint(x: array[0].double, d: array[1].double) : nil }
  var size: SceneSize { SceneSize(w: self["w"].double, h: self["h"].double) }
}

func fixture(_ name: String) throws -> Value {
  let url = try #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
  return Value(json: try JSONSerialization.jsonObject(with: Data(contentsOf: url), options: [.fragmentsAllowed]))
}

struct Mismatch: CustomStringConvertible {
  let path: String
  let expected: String
  let actual: String
  var description: String { "\(path): web \(expected), swift \(actual)" }
}

func compare(_ expected: Value, _ actual: Value, _ path: String = "", tolerance: Double = 1e-6, worst: inout Double, into out: inout [Mismatch]) {
  switch (expected, actual) {
  case (.num(let a), .num(let b)):
    if a == b { return }
    let error = abs(a - b)
    if a.isFinite && b.isFinite { worst = max(worst, error) }
    if !(error <= tolerance) { out.append(Mismatch(path: path, expected: "\(a)", actual: "\(b)")) }
  case (.arr(let a), .arr(let b)):
    if a.count != b.count { out.append(Mismatch(path: path + ".count", expected: "\(a.count)", actual: "\(b.count)")); return }
    for i in a.indices { compare(a[i], b[i], "\(path)[\(i)]", tolerance: tolerance, worst: &worst, into: &out) }
  case (.obj(let a), .obj(let b)):
    for key in Set(a.keys).union(b.keys).sorted() {
      compare(a[key] ?? .null, b[key] ?? .null, path + "." + key, tolerance: tolerance, worst: &worst, into: &out)
    }
  case (.str(let a), .str(let b)) where a == b: return
  case (.bool(let a), .bool(let b)) where a == b: return
  case (.null, .null): return
  default: out.append(Mismatch(path: path, expected: expected.description, actual: actual.description))
  }
}

enum Encode {
  static func point(_ p: RoomPoint?) -> Value { p.map { .arr([.num($0.x), .num($0.d)]) } ?? .null }
  static func num(_ v: Double?) -> Value { v.map { .num($0) } ?? .null }
  static func str(_ v: String?) -> Value { v.map { .str($0) } ?? .null }

  static func world(_ world: RoomWorld) -> Value {
    .obj([
      "size": .obj(["w": .num(world.layout.size.w), "h": .num(world.layout.size.h)]),
      "still": .bool(world.still),
      "opening": .bool(world.opening),
      "lights": .obj(["want": .bool(world.lights.want), "on": .bool(world.lights.on), "since": .num(world.lights.since)]),
      "arranged": .str(world.arrangedFor.key),
      "goals": .arr(world.goals.entries.map { .arr([.str($0.id), point($0.point)]) }),
      "bodies": .arr(world.bodies.map(body)),
    ])
  }

  static func body(_ b: RoomBody) -> Value {
    .obj([
      "id": .str(b.id),
      "rand": .num(Double(b.random.state)),
      "state": .str(b.state.rawValue),
      "with": str(b.with),
      "since": .num(b.since),
      "x": .num(b.x),
      "d": .num(b.d),
      "dir": .num(Double(b.dir)),
      "hop": b.hop.map { .obj(["from": point($0.from), "to": point($0.to), "start": .num($0.start), "dur": .num($0.dur)]) } ?? .null,
      "landed": .num(b.landed),
      "anchor": point(b.anchor),
      "pastime": b.pastime.map { p in
        .obj(["kind": .str(p.kind.name), "spot": str(p.spot), "at": point(p.at), "host": str(p.host), "dur": .num(p.dur),
              "since": .num(p.since), "until": .num(p.until), "giveUpAt": .num(p.giveUpAt)])
      } ?? .null,
      "lastPastime": str(b.lastPastime?.rawValue),
      "departAt": .num(b.departAt),
      "walk": b.walk.map { .obj(["goal": point($0.goal), "hops": .num(Double($0.hops))]) } ?? .null,
      "seat": b.seat.map { .obj(["zone": .str($0.zone.rawValue), "index": .num(Double($0.index))]) } ?? .null,
      "blockedSince": num(b.blockedSince),
      "retryAt": .num(b.retryAt),
      "route": b.route.map { .obj(["goal": point($0.goal), "points": .arr($0.points.map(point)), "next": .num(Double($0.next))]) } ?? .null,
      "progress": b.progress.map { .obj(["goal": point($0.goal), "best": .num($0.best), "at": .num($0.at)]) } ?? .null,
      "makeWay": b.makeWay.map { .obj(["for": .str($0.for), "at": point($0.at), "until": .num($0.until)]) } ?? .null,
    ])
  }

  static func pose(_ p: RoomBotPose) -> Value {
    .obj([
      "id": .str(p.id), "state": .str(p.state.rawValue), "x": .num(p.x), "d": .num(p.d), "lift": .num(p.lift),
      "sx": .num(p.sx), "sy": .num(p.sy), "dir": .num(Double(p.dir)), "look": .str(p.look.rawValue), "moving": .bool(p.moving),
      "settled": .bool(p.settled), "partner": str(p.partner),
      "seat": p.seat.map { .obj(["zone": .str($0.zone.rawValue), "x": .num($0.seat.x), "d": .num($0.seat.d), "row": .num(Double($0.seat.row)), "raise": .num($0.seat.raise)]) } ?? .null,
      "pastime": str(p.pastime?.name), "raise": .num(p.raise),
    ])
  }
}

enum Restore {
  static func counts(_ key: String) -> SeatCounts {
    let parts = key.split(separator: ",").compactMap { Int($0) }
    guard parts.count == 4 else { return SeatCounts() }
    return SeatCounts(work: parts[0], lounge: parts[1], nook: parts[2], edge: parts[3])
  }

  static func kind(_ name: String) -> ActivityKind { name == "lamp" ? .lamp : .pastime(Pastime(rawValue: name)!) }

  static func world(_ v: Value) -> RoomWorld {
    let layout = RoomLayout(v["size"].size)
    let lights = v["lights"]
    let world = RoomWorld(layout: layout, still: v["still"].bool, lights: RoomLights(want: lights["want"].bool, on: lights["on"].bool, since: lights["since"].double))
    world.opening = v["opening"].bool
    let key = v["arranged"].string ?? ""
    world.arrangement = layout.arrange(counts(key))
    world.arrangedFor = (layout, key)
    for entry in v["goals"].array { world.goals[entry.array[0].string!] = entry.array[1].point }
    for b in v["bodies"].array { world.insert(body(b)) }
    return world
  }

  static func body(_ v: Value) -> RoomBody {
    let body = RoomBody(id: v["id"].string!, random: Mulberry32(seed: UInt32(v["rand"].double)), state: ActivityState(rawValue: v["state"].string!)!,
                        with: v["with"].string, since: v["since"].double, x: v["x"].double, d: v["d"].double, dir: v["dir"].int)
    let hop = v["hop"]
    if !hop.isNull { body.hop = RoomHop(from: hop["from"].point!, to: hop["to"].point!, start: hop["start"].double, dur: hop["dur"].double) }
    body.landed = v["landed"].double
    body.anchor = v["anchor"].point
    let p = v["pastime"]
    if !p.isNull {
      body.pastime = RoomActivity(kind: kind(p["kind"].string!), spot: p["spot"].string, at: p["at"].point!, host: p["host"].string, dur: p["dur"].double,
                                  since: p["since"].double, until: p["until"].double, giveUpAt: p["giveUpAt"].double)
    }
    body.lastPastime = v["lastPastime"].string.flatMap(Pastime.init(rawValue:))
    body.departAt = v["departAt"].double
    let walk = v["walk"]
    if !walk.isNull { body.walk = RoomWalk(goal: walk["goal"].point!, hops: walk["hops"].int) }
    let seat = v["seat"]
    if !seat.isNull { body.seat = SeatRef(zone: SeatZone(rawValue: seat["zone"].string!)!, index: seat["index"].int) }
    body.blockedSince = v["blockedSince"].isNull ? nil : v["blockedSince"].double
    body.retryAt = v["retryAt"].double
    let route = v["route"]
    if !route.isNull { body.route = RoomRoute(goal: route["goal"].point!, points: route["points"].array.map { $0.point! }, next: route["next"].int) }
    let progress = v["progress"]
    if !progress.isNull { body.progress = RoomProgress(goal: progress["goal"].point!, best: progress["best"].double, at: progress["at"].double) }
    let makeWay = v["makeWay"]
    if !makeWay.isNull { body.makeWay = RoomMakeWay(for: makeWay["for"].string!, at: makeWay["at"].point!, until: makeWay["until"].double) }
    return body
  }

  static func inputs(_ v: Value) -> [RoomBotInput] {
    v.array.map { RoomBotInput(id: $0["id"].string!, state: ActivityState(rawValue: $0["state"].string!)!, with: $0["with"].string) }
  }
}
