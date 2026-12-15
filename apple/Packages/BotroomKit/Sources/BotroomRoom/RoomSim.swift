import BotroomFaces
import Foundation

public enum RoomSim {
  static let firstStayMs = 6000.0
  static let firstStaySpreadMs = 40_000.0

  public static func createWorld(_ layout: RoomLayout, _ bots: [RoomBotInput], now: Double, still: Bool = false, lights: Bool = false) -> RoomWorld {
    let world = RoomWorld(layout: layout, still: still, lights: RoomLights(want: lights, on: lights, since: -.infinity))
    for bot in bots { addBody(world, bot, now) }
    world.opening = true
    step(world, now)
    world.opening = false
    for body in world.bodies {
      let goal = world.goals[body.id]!
      body.x = goal.x
      body.d = goal.d
      body.hop = nil
      body.departAt = -.infinity
      body.walk = nil
      if let p = body.pastime {
        p.since = -.infinity
        p.until = now + min(p.dur, firstStayMs + body.rand() * firstStaySpreadMs)
      }
    }
    for body in world.bodies {
      guard let p = body.pastime, p.isChat, let hostId = p.host, let host = world.body(hostId)?.pastime else { continue }
      p.until = host.until
    }
    return world
  }

  static func addBody(_ world: RoomWorld, _ bot: RoomBotInput, _ now: Double) {
    var random = Mulberry32(seed: FaceSeed.fnv1a(bot.id))
    let start = freeSpot(world, world.layout.floor, { random.next() })
    let dir = random.next() < 0.5 ? -1 : 1
    let body = RoomBody(id: bot.id, random: random, state: bot.state, with: bot.with, since: now, x: start.x, d: start.d, dir: dir)
    if RoomBehaviour.of(bot.state).zone == .here { body.anchor = hereAnchor(world, body) }
    world.insert(body)
  }

  public static func syncBots(_ world: RoomWorld, _ bots: [RoomBotInput], now: Double) {
    var seen = Set<String>()
    for bot in bots {
      seen.insert(bot.id)
      guard let body = world.body(bot.id) else {
        addBody(world, bot, now)
        continue
      }
      let nextWith = bot.with.flatMap { !$0.isEmpty && $0 != bot.id ? $0 : nil }
      if body.state == bot.state && body.with == nextWith { continue }
      let before = RoomBehaviour.of(body.state)
      body.state = bot.state
      body.with = nextWith
      body.since = now
      body.blockedSince = nil
      body.route = nil
      body.progress = nil
      let behaviour = RoomBehaviour.of(bot.state)
      body.anchor = behaviour.zone == .here ? hereAnchor(world, body) : nil
      if !behaviour.wanders || !before.wanders { Pastimes.end(world, body, now) }
      if !world.still { body.departAt = now + RoomConstants.pauseMs * (1 + body.rand()) }
    }
    for body in world.bodies where !seen.contains(body.id) {
      Pastimes.end(world, body, now)
      world.remove(body.id)
      world.goals[body.id] = nil
    }
    if world.still { step(world, now) }
  }

  static func hereAnchor(_ world: RoomWorld, _ body: RoomBody) -> RoomPoint {
    let at = body.hop?.to ?? body.point
    if !RoomBehaviour.of(body.state).attention || at.d >= world.layout.floor.d0 { return at }
    return nearestOpen(world, RoomPoint(x: at.x, d: world.layout.floor.d0), body.id) ?? at
  }

  static func seatZoneOf(_ world: RoomWorld, _ body: RoomBody) -> SeatZone? {
    guard let zone = RoomBehaviour.of(body.state).zone.seatZone else { return nil }
    if let mate = body.with, world.has(mate) { return nil }
    return zone
  }

  static func assignSeats(_ world: RoomWorld) {
    var taken: [SeatZone: Set<Int>] = [.work: [], .lounge: [], .nook: [], .edge: []]
    let bodies = world.bodies.sorted { JS.localeCompare($0.id, $1.id) < 0 }
    for body in bodies {
      let zone = seatZoneOf(world, body)
      if let zone, let seat = body.seat, seat.zone == zone, !taken[zone]!.contains(seat.index) {
        taken[zone]!.insert(seat.index)
      } else {
        body.seat = nil
      }
    }
    for body in bodies {
      guard let zone = seatZoneOf(world, body), body.seat == nil else { continue }
      var index = 0
      while taken[zone]!.contains(index) { index += 1 }
      taken[zone]!.insert(index)
      body.seat = SeatRef(zone: zone, index: index)
    }
    var counts = SeatCounts()
    for zone in SeatZone.allCases { counts[zone] = taken[zone]!.isEmpty ? 0 : taken[zone]!.max()! + 1 }
    let key = SeatZone.allCases.map { String(counts[$0]) }.joined(separator: ",")
    if world.arrangedFor.layout != world.layout || world.arrangedFor.key != key {
      world.arrangement = world.layout.arrange(counts)
      world.arrangedFor = (world.layout, key)
    }
  }

  static func beside(_ world: RoomWorld, _ body: RoomBody, _ partner: RoomPoint, partnerId: String, spacing: Double = 1.05) -> RoomPoint {
    let b = world.layout.bounds
    let offset = world.layout.gap * spacing
    let preferred = body.x >= partner.x ? 1.0 : -1.0
    var best: RoomPoint?
    var bestRoom = -Double.infinity
    for side in [preferred, -preferred] {
      let x = partner.x + side * offset
      if x < b.x0 || x > b.x1 { continue }
      let spot = RoomPoint(x: x, d: partner.d)
      if blockedAt(world, spot, world.layout.gap * 0.15) { continue }
      var room = Double.infinity
      for (id, other) in world.goals.entries where id != body.id && id != partnerId {
        room = min(room, distance(world.layout, spot, other))
      }
      if room > bestRoom + (best != nil ? world.layout.gap * 0.25 : 0) {
        best = spot
        bestRoom = room
      }
    }
    return best ?? RoomPoint(x: clamp(partner.x + preferred * offset, b.x0, b.x1), d: partner.d)
  }

  static func goalFor(_ world: RoomWorld, _ body: RoomBody) -> RoomPoint {
    let behaviour = RoomBehaviour.of(body.state)
    if let mateId = body.with, let mate = world.body(mateId) {
      return beside(world, body, world.goals[mate.id] ?? mate.point, partnerId: mate.id)
    }
    if behaviour.zone == .here { return body.anchor ?? body.point }
    if behaviour.zone == .floor {
      guard let p = body.pastime else { return body.point }
      if p.isChat, let hostId = p.host, hostId != body.id, let host = world.body(hostId) { return chatPlace(world, body, host) }
      return p.at
    }
    if let seat = body.seat, let place = world.arrangement.seat(seat.zone, seat.index) { return place.point }
    if body.anchor == nil { body.anchor = freeSpot(world, world.layout.floor, body.rand, body.id) }
    return body.anchor!
  }

  static func chatPlace(_ world: RoomWorld, _ body: RoomBody, _ host: RoomBody) -> RoomPoint {
    let hostAt = host.point
    let guests = guestsOf(world, host.id)
    guard let first = guests.first, first.id != body.id else { return beside(world, body, hostAt, partnerId: host.id) }
    let firstAt = world.goals[first.id] ?? first.point
    let side = firstAt.x >= host.x ? -1.0 : 1.0
    let layout = world.layout
    let offset = layout.gap * 1.05
    let across = RoomPoint(x: host.x + side * offset, d: host.d)
    if inRect(layout.bounds, across) && !blockedAt(world, across, layout.gap * 0.15) { return across }
    let d = host.d + (offset * 0.9) / layout.aspect
    return RoomPoint(x: host.x - side * offset * 0.5, d: d <= layout.bounds.d1 ? d : host.d - (offset * 0.9) / layout.aspect)
  }

  static func mobility(_ world: RoomWorld, _ body: RoomBody) -> Double {
    let behaviour = RoomBehaviour.of(body.state)
    if behaviour.zone == .here { return 0.15 }
    if body.with != nil { return 0.6 }
    if behaviour.wanders {
      guard let p = body.pastime else { return 1 }
      if p.spot != nil { return 0.02 }
      return p.isChat ? (p.host == body.id ? 0.3 : 0.6) : 0.5
    }
    return seated(world, body) ? 0.02 : 0.6
  }

  static func space(_ world: RoomWorld, _ goals: inout OrderedPoints) {
    let layout = world.layout
    let ids = goals.keys.sorted(by: JS.codeUnitLess)
    let b = layout.bounds
    func keep(_ p: inout RoomPoint) {
      p.x = clamp(p.x, b.x0, b.x1)
      p.d = clamp(p.d, b.d0, b.d1)
    }
    for _ in 0..<10 {
      var moved = false
      for i in 0..<ids.count {
        for j in (i + 1)..<max(i + 1, ids.count) {
          var a = goals[ids[i]]!
          var c = goals[ids[j]]!
          var dx = c.x - a.x
          var dy = (c.d - a.d) * layout.aspect
          var dist = JS.hypot(dx, dy)
          if dist >= layout.gap { continue }
          if dist < 1e-6 {
            dx = 1
            dy = 0
            dist = 1
          }
          let overlap = layout.gap - min(dist, layout.gap)
          let wa = mobility(world, world.body(ids[i])!)
          let wc = mobility(world, world.body(ids[j])!)
          let share = wa + wc
          let ux = dx / dist
          let uy = dy / dist
          a.x -= ux * overlap * (wa / share)
          a.d -= (uy * overlap * (wa / share)) / layout.aspect
          c.x += ux * overlap * (wc / share)
          c.d += (uy * overlap * (wc / share)) / layout.aspect
          keep(&a)
          keep(&c)
          goals[ids[i]] = a
          goals[ids[j]] = c
          moved = true
        }
      }
      if !moved { break }
    }
    for id in ids {
      let body = world.body(id)!
      if seated(world, body) || body.pastime?.spot != nil { continue }
      var p = goals[id]!
      for rect in world.arrangement.blocked {
        let mx = layout.gap * 0.3
        if rect.spot != nil || !inRect(rect, p, mx, mx / layout.aspect) { continue }
        p.d = p.d < (rect.d0 + rect.d1) / 2 ? rect.d0 - mx / layout.aspect : rect.d1 + mx / layout.aspect
        keep(&p)
      }
      goals[id] = p
    }
  }
}
