import Foundation

extension RoomSim {
  public static func poses(_ world: RoomWorld, _ now: Double) -> [RoomBotPose] {
    world.bodies.map { pose(world, $0, now) }
  }

  public static func positionAt(_ world: RoomWorld, _ id: String, _ now: Double) -> RoomPoint? {
    guard let body = world.body(id) else { return nil }
    guard let hop = body.hop, !world.still else { return body.point }
    let t = clamp((now - hop.start) / hop.dur, 0, 1)
    let eased = t * t * (3 - 2 * t)
    return RoomPoint(x: lerp(hop.from.x, hop.to.x, eased), d: lerp(hop.from.d, hop.to.d, eased))
  }

  static func pose(_ world: RoomWorld, _ body: RoomBody, _ now: Double) -> RoomBotPose {
    let behaviour = RoomBehaviour.of(body.state)
    let goal = world.goals[body.id] ?? body.point
    let at = positionAt(world, body.id, now)!
    var lift = 0.0
    var sx = 1.0
    var sy = 1.0
    var dir = body.dir
    let moving = body.hop != nil && !world.still

    if moving, let hop = body.hop {
      let t = clamp((now - hop.start) / hop.dur, 0, 1)
      lift = sin(Double.pi * t) * 0.55
      let stretch = t < 0.15 ? -0.1 * (1 - t / 0.15) : 0.08 * sin(Double.pi * t)
      sy = 1 + stretch
      sx = 1 - stretch * 0.7
    } else if !world.still && now - body.landed < RoomConstants.landMs {
      let k = (now - body.landed) / RoomConstants.landMs
      let squash = 0.12 * sin(Double.pi * k)
      sy = 1 - squash
      sx = 1 + squash * 0.7
    }

    let settled = !moving && distance(world.layout, body.point, goal) < RoomConstants.arrived * 2
    var look: RoomGaze = moving ? .travel : .side
    var partner: String?
    let seat = settled ? body.seat.flatMap { world.arrangement.seat($0.zone, $0.index) } : nil
    let seatless = body.seat.map { world.arrangement.seat($0.zone, $0.index) == nil } ?? false

    let p = behaviour.wanders ? body.pastime : nil
    let doing = settled && p != nil && p!.until != .infinity ? p : nil
    let spot = doing?.spot.flatMap { id in world.arrangement.spots.first { $0.id == id } }

    if !moving {
      let mateId = body.with ?? (p?.isChat == true ? chatMate(world, body, p?.host) : nil)
      let mate = mateId.flatMap { world.body($0) }
      if let mate, settled {
        partner = mate.id
        dir = mate.x >= body.x ? 1 : -1
        look = .side
      } else if behaviour.facesViewer && settled {
        look = .viewer
      } else if behaviour.laptop && settled && !seatless {
        look = .work
      } else if settled, let seatRef = body.seat, !seatless {
        dir = world.layout.facing[seatRef.zone] ?? dir
      } else if let doing {
        if let spot { dir = spot.dir }
        if doing.kind == .lamp, let lamp = world.arrangement.lamp { dir = lamp.x >= body.x ? 1 : -1 }
        switch doing.kind {
        case .lamp, .pastime(.window): look = .up
        case .pastime(.read), .pastime(.tea), .pastime(.nap): look = .down
        default: look = .side
        }
      } else if !settled && !world.still && now < body.departAt {
        if abs(goal.x - body.x) > 0.002 { dir = goal.x > body.x ? 1 : -1 }
        look = .travel
      }
    }
    if doing?.kind == .pastime(.nap) {
      sy *= 0.93
      sx *= 1.05
    }

    if !world.still && behaviour.attention && !moving {
      let elapsed = now - body.since
      if elapsed < RoomBehaviour.attentionMs {
        let phase = elapsed.truncatingRemainder(dividingBy: 1000) / 1000
        if phase < 0.42 {
          let t = phase / 0.42
          lift = sin(Double.pi * t) * 0.32
          sy = 1 + 0.06 * sin(Double.pi * t)
          sx = 1 - 0.04 * sin(Double.pi * t)
        }
      } else {
        lift = (0.05 * (1 + sin(((elapsed - RoomBehaviour.attentionMs) / 2400) * Double.pi * 2 - Double.pi / 2))) / 2
      }
    }
    if behaviour.slumps && !moving {
      sy *= 0.93
      sx *= 1.04
    }

    let seatPose = seat.flatMap { s in body.seat.map { (zone: $0.zone, seat: s) } }
    return RoomBotPose(id: body.id, state: body.state, behaviour: behaviour, x: at.x, d: at.d, lift: lift, sx: sx, sy: sy, dir: dir,
                       look: look, moving: moving, settled: settled, partner: partner, seat: seatPose,
                       pastime: doing?.kind, raise: seat?.raise ?? spot?.raise ?? 0)
  }

  static func chatMate(_ world: RoomWorld, _ body: RoomBody, _ host: String?) -> String? {
    guard let host else { return nil }
    if host != body.id { return world.has(host) ? host : nil }
    return guestsOf(world, host).first { $0.pastime!.until != .infinity }?.id
  }
}
