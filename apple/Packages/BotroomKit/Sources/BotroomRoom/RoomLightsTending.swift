import Foundation

public enum RoomLamp {
  public static let lampMs = 2500.0
  public static let aloneMs = 45_000.0

  public static func setLights(_ world: RoomWorld, want: Bool, now: Double) {
    guard world.lights.want != want else { return }
    world.lights.want = want
    world.lights.since = now
    if world.still { world.lights.on = want }
  }

  static func tend(_ world: RoomWorld, _ now: Double) {
    let lights = world.lights
    if lights.on == lights.want { return }
    guard !world.still, let lamp = world.arrangement.lamp, now - lights.since < aloneMs else {
      world.lights.on = lights.want
      return
    }
    let bodies = world.bodies
    if bodies.contains(where: { $0.pastime?.kind == .lamp }) { return }
    func rank(_ body: RoomBody) -> Int { body.pastime?.isChat == true ? 1 : 0 }
    let free = bodies.filter { RoomBehaviour.of($0.state).wanders && $0.hop == nil }.sorted { a, b in
      if rank(a) != rank(b) { return rank(a) < rank(b) }
      let da = distance(world.layout, a.point, lamp), db = distance(world.layout, b.point, lamp)
      if da - db != 0 { return da - db < 0 }
      return JS.localeCompare(a.id, b.id) < 0
    }
    guard let bot = free.first else { return }
    Pastimes.end(world, bot, now)
    let at = nearestOpen(world, RoomPoint(x: lamp.x - world.layout.gap * 0.7, d: lamp.d + 0.04), bot.id)
      ?? freeSpot(world, world.layout.floor, bot.rand, bot.id)
    bot.pastime = RoomActivity(kind: .lamp, spot: nil, at: at, host: nil, dur: lampMs, since: now, until: .infinity, giveUpAt: now + RoomConstants.giveUpMs)
    bot.departAt = now + RoomConstants.pauseMs
  }

  static func wake(_ world: RoomWorld, _ now: Double) -> Double {
    let lights = world.lights
    if lights.on == lights.want || world.still { return .infinity }
    if world.bodies.contains(where: { $0.pastime?.kind == .lamp }) { return lights.since + aloneMs }
    let anyFree = world.bodies.contains { RoomBehaviour.of($0.state).wanders && $0.hop == nil }
    return anyFree ? now : lights.since + aloneMs
  }
}
