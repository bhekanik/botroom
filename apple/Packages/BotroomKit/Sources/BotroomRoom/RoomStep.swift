import Foundation

extension RoomSim {
  public static func step(_ world: RoomWorld, _ now: Double) {
    let layout = world.layout
    assignSeats(world)

    for body in world.bodies {
      if !RoomBehaviour.of(body.state).wanders || body.hop != nil { continue }
      if let p = body.pastime, p.until == .infinity {
        let goal = world.goals[body.id]
        if let goal, distance(layout, body.point, goal) < RoomConstants.arrived, !p.isChat || p.host != body.id {
          Pastimes.arrive(world, p, now)
        } else if now >= p.giveUpAt {
          Pastimes.end(world, body, now)
        }
      }
      let needs = world.still ? body.pastime == nil : body.pastime.map { now >= $0.until } ?? true
      if needs { Pastimes.start(world, body, now) }
    }
    RoomLamp.tend(world, now)

    var goals = OrderedPoints()
    func rank(_ b: RoomBody) -> Int {
      if b.with != nil { return 2 }
      return b.pastime?.isChat == true && b.pastime?.host != b.id ? 1 : 0
    }
    let ordered = world.bodies.sorted { a, b in
      rank(a) != rank(b) ? rank(a) < rank(b) : JS.localeCompare(a.id, b.id) < 0
    }
    for body in ordered {
      let goal = goalFor(world, body)
      goals[body.id] = goal
      world.goals[body.id] = goal
    }
    space(world, &goals)
    world.goals = goals

    for body in world.bodies {
      if world.still {
        let goal = goals[body.id]!
        body.x = goal.x
        body.d = goal.d
        body.hop = nil
        continue
      }
      if let hop = body.hop, now >= hop.start + hop.dur {
        body.x = hop.to.x
        body.d = hop.to.d
        body.hop = nil
        body.landed = now
      }
    }
    if world.still { return }

    for body in world.bodies.sorted(by: { JS.localeCompare($0.id, $1.id) < 0 }) {
      if body.hop != nil { continue }
      if let makeWay = body.makeWay {
        let other = world.body(makeWay.for)
        let otherGoal = other.flatMap { goals[$0.id] }
        let through = other == nil || otherGoal == nil || (other!.hop == nil && distance(layout, other!.point, otherGoal!) < RoomConstants.arrived)
        if through || now >= makeWay.until { body.makeWay = nil }
      }
      let goal = body.makeWay?.at ?? goals[body.id]!
      let dist = distance(layout, body.point, goal)
      if dist < RoomConstants.arrived {
        body.blockedSince = nil
        continue
      }
      if now < body.landed + RoomConstants.restMs || now < body.retryAt || now < body.departAt { continue }
      if body.walk == nil || distance(layout, body.walk!.goal, goal) > layout.gap * 0.5 {
        body.walk = RoomWalk(goal: goal, hops: 0)
      }
      let reach = Steering.easedReach(body.walk!.hops, dist)
      if let progress = body.progress, distance(layout, progress.goal, goal) <= layout.gap * 0.5, !(dist < progress.best - layout.gap * 0.1) {
        if now - progress.at > RoomConstants.stallMs {
          body.progress = RoomProgress(goal: goal, best: dist, at: now)
          body.route = nil
          body.blockedSince = now - RoomConstants.yieldAfterMs
        }
      } else {
        body.progress = RoomProgress(goal: goal, best: dist, at: now)
      }
      var to: RoomPoint? = body.blockedSince.map { now - $0 >= RoomConstants.yieldAfterMs } == true
        ? nil
        : Steering.planHop(world, id: body.id, at: body.point, goal: goal, reach: reach)
      if to == nil {
        if body.blockedSince == nil { body.blockedSince = now }
        if now - body.blockedSince! >= RoomConstants.yieldAfterMs {
          let ahead = body.makeWay != nil ? nil : Steering.rightOfWay(world, body)
          let priority = ahead?.makeWay?.for == body.id ? nil : ahead
          let spot = priority.flatMap { Steering.offTheWay(world, body, $0) }
          if let priority, let spot {
            body.makeWay = RoomMakeWay(for: priority.id, at: spot, until: now + RoomConstants.makeWayMs)
            body.route = nil
            body.blockedSince = nil
            body.progress = nil
            continue
          }
          let asked = Steering.askToMakeWay(world, body, now)
          let waitedOn = asked || world.bodies.contains { $0.makeWay?.for == body.id }
          to = waitedOn ? nil : Steering.yieldHop(world, body, priority)
          body.route = nil
          body.blockedSince = now
        }
        if to == nil {
          body.retryAt = now + RoomConstants.retryMs
          continue
        }
      }
      let target = to!
      let length = distance(layout, body.point, target)
      if length < RoomConstants.arrived * 0.5 {
        if body.blockedSince == nil { body.blockedSince = now }
        body.retryAt = now + RoomConstants.retryMs
        continue
      }
      if distance(layout, target, goal) < dist - 1e-6 { body.blockedSince = nil }
      if abs(target.x - body.x) > 0.002 { body.dir = target.x > body.x ? 1 : -1 }
      body.walk!.hops += 1
      body.hop = RoomHop(from: body.point, to: target, start: now,
                         dur: RoomConstants.hopMs * (0.7 + (0.3 * min(length, RoomConstants.hop)) / RoomConstants.hop))
    }
  }

  public static func nextWake(_ world: RoomWorld, _ now: Double) -> Double {
    if world.still { return .infinity }
    var wake = RoomLamp.wake(world, now)
    for body in world.bodies {
      if body.hop != nil || now - body.landed < RoomConstants.landMs + RoomConstants.restMs { return now }
      if let goal = world.goals[body.id], distance(world.layout, body.point, goal) >= RoomConstants.arrived {
        wake = min(wake, max(body.landed + RoomConstants.restMs, body.retryAt, body.departAt))
      } else if RoomBehaviour.of(body.state).wanders {
        let p = body.pastime
        wake = min(wake, p == nil || (p!.until == .infinity && p!.host != body.id) ? now : p!.until)
      }
    }
    return max(wake, now)
  }
}
