import Foundation

public enum Pastime: String, CaseIterable, Sendable {
  case read, tv, chat, nap, tea, window

  var weight: Double {
    switch self {
    case .read: 1.4
    case .tv: 2.4
    case .chat: 2.6
    case .nap: 1.2
    case .tea: 1.4
    case .window: 1.2
    }
  }
}

enum Pastimes {
  static let dwellMinMs = 30_000.0
  static let dwellMaxMs = 180_000.0
  static let chatMinMs = 20_000.0

  static func dwell(_ rand: () -> Double) -> Double {
    JS.round(dwellMinMs + pow(rand(), 1.6) * (dwellMaxMs - dwellMinMs))
  }

  static func choose(_ rand: () -> Double, possible: Set<Pastime>, last: Pastime?) -> Pastime {
    let options = Pastime.allCases.filter { $0 == .read || possible.contains($0) }
    let weights = options.map { $0.weight * ($0 == last ? 0.3 : 1) }
    var pick = rand() * weights.reduce(0, +)
    for (i, option) in options.enumerated() {
      pick -= weights[i]
      if pick < 0 { return option }
    }
    return options[options.count - 1]
  }

  static func end(_ world: RoomWorld, _ body: RoomBody, _ now: Double) {
    let p = body.pastime
    body.pastime = nil
    guard let p, p.isChat, let host = p.host else { return }
    let members = world.bodies.filter { $0.isChatting(with: host) && $0.id != body.id }
    if host == body.id || members.count < 2 {
      for other in members { other.pastime!.until = min(other.pastime!.until, now) }
    }
  }

  static func start(_ world: RoomWorld, _ body: RoomBody, _ now: Double) {
    end(world, body, now)
    var taken = Set<String>()
    for other in world.bodies where other.id != body.id {
      if let spot = other.pastime?.spot { taken.insert(spot) }
    }
    let open = world.arrangement.spots.filter { !taken.contains($0.id) }
    var possible = Set(open.map(\.pastime))
    let partner = world.still ? nil : chatPartner(world, body, now)
    if partner != nil { possible.insert(.chat) }
    let kind = choose(body.rand, possible: possible, last: body.lastPastime)
    body.lastPastime = kind
    func activity(_ at: RoomPoint, _ spot: String?, _ host: String?, _ dur: Double) -> RoomActivity {
      RoomActivity(kind: .pastime(kind), spot: spot, at: at, host: host, dur: dur, since: now, until: .infinity, giveUpAt: now + RoomConstants.giveUpMs)
    }

    if kind == .chat, let partner {
      if partner.pastime?.isChat == true {
        body.pastime = activity(body.point, nil, partner.id, chatMinMs)
      } else {
        let dur = max(dwell(body.rand), dwellMinMs)
        partner.pastime = RoomActivity(kind: .pastime(.chat), spot: nil, at: partner.point, host: partner.id, dur: dur,
                                       since: now, until: .infinity, giveUpAt: .infinity)
        partner.lastPastime = .chat
        body.pastime = activity(body.point, nil, partner.id, dur)
      }
    } else {
      let choices = open.filter { $0.pastime == kind }
      let floor = kind == .read && (choices.isEmpty || body.rand() < 0.5)
      let spot: RoomSpot? = floor ? nil : {
        let index = Int((body.rand() * Double(choices.count)).rounded(.down))
        return index < choices.count ? choices[index] : nil
      }()
      let at = spot.map(\.point) ?? freeSpot(world, world.layout.floor, body.rand, body.id)
      body.pastime = activity(at, spot?.id, nil, dwell(body.rand))
    }
    if !world.still { body.departAt = now + RoomConstants.pauseMs * (1 + body.rand()) }
  }

  static func arrive(_ world: RoomWorld, _ p: RoomActivity, _ now: Double) {
    p.since = now
    p.until = now + p.dur
    if p.kind == .lamp { world.lights.on = world.lights.want }
    guard p.isChat, let hostId = p.host, let host = world.body(hostId)?.pastime else { return }
    if host.until == .infinity {
      host.since = now
      host.until = p.until
    } else {
      let until = max(host.until, now + chatMinMs)
      host.until = until
      for guest in guestsOf(world, hostId) where guest.pastime!.until != .infinity { guest.pastime!.until = until }
    }
  }

  static func chatPartner(_ world: RoomWorld, _ body: RoomBody, _ now: Double) -> RoomBody? {
    let free = world.bodies.filter { $0.id != body.id && RoomBehaviour.of($0.state).wanders && $0.hop == nil }
    let rooms = free.filter { other in
      guard let p = other.pastime else { return false }
      return p.isChat && p.host == other.id && p.until != .infinity && p.until - now > chatMinMs && guestsOf(world, other.id).count == 1
    }
    let hosts = !rooms.isEmpty ? rooms : free.filter { other in
      let p = other.pastime
      let goal = world.goals[other.id]
      let settled = goal != nil && distance(world.layout, other.point, goal!) < RoomConstants.arrived
      if world.opening { return p?.kind == .pastime(.read) && p?.spot == nil }
      guard settled else { return false }
      guard let p else { return true }
      return p.kind == .pastime(.read) && p.spot == nil && p.until != .infinity && now - p.since >= dwellMinMs
    }
    if hosts.isEmpty { return nil }
    return hosts[Int((body.rand() * Double(hosts.count)).rounded(.down))]
  }
}
