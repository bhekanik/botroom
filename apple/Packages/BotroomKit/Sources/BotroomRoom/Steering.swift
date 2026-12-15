import Foundation

struct Obstacle {
  let a: RoomPoint
  let b: RoomPoint
  let floor: Double
}

enum Steering {
  static func obstacles(_ world: RoomWorld, _ selfId: String, _ from: RoomPoint, _ radius: Double) -> [Obstacle] {
    var out: [Obstacle] = []
    for other in world.bodies where other.id != selfId {
      let a = other.hop?.from ?? other.point
      let b = other.hop?.to ?? a
      let start = segmentDistance(world.layout, from, a, b)
      out.append(Obstacle(a: a, b: b, floor: start < radius ? start - 1e-9 : radius))
    }
    return out
  }

  static func clearAt(_ world: RoomWorld, _ p: RoomPoint, _ obstacles: [Obstacle], _ selfBody: RoomBody?) -> Bool {
    if blockedAt(world, p, world.layout.gap * 0.15, selfBody) { return false }
    for o in obstacles where segmentDistance(world.layout, p, o.a, o.b) < o.floor { return false }
    return true
  }

  static func segmentClear(_ world: RoomWorld, _ from: RoomPoint, _ to: RoomPoint, _ obstacles: [Obstacle], _ selfBody: RoomBody?) -> Bool {
    let len = distance(world.layout, from, to)
    let steps = max(1, Int((len / (world.layout.gap * 0.2)).rounded(.up)))
    for i in 1...steps {
      let t = Double(i) / Double(steps)
      if !clearAt(world, RoomPoint(x: lerp(from.x, to.x, t), d: lerp(from.d, to.d, t)), obstacles, selfBody) { return false }
    }
    return true
  }

  static func planHop(_ world: RoomWorld, id: String, at from: RoomPoint, goal: RoomPoint, reach: Double = RoomConstants.hop) -> RoomPoint? {
    let layout = world.layout
    let known = world.body(id)
    let radius = layout.gap * RoomConstants.clearance
    let obstacles = Steering.obstacles(world, id, from, radius)
    let dist = distance(layout, from, goal)
    func toward(_ target: RoomPoint) -> RoomPoint {
      let far = distance(layout, from, target)
      if far <= reach { return target }
      let t = reach / far
      return RoomPoint(x: lerp(from.x, target.x, t), d: lerp(from.d, target.d, t))
    }

    if !clearAt(world, goal, obstacles, known) && dist > RoomConstants.arrived { return nil }
    if segmentClear(world, from, goal, obstacles, known) {
      known?.route = nil
      return toward(goal)
    }
    let kept = known?.route.flatMap { distance(layout, $0.goal, goal) < RoomConstants.arrived ? $0 : nil }
    if let kept, let along = stepAlong(world, from, kept, obstacles, known, reach) { return along }
    let path = gridPath(world, from, goal, obstacles, known)
    let route = path.map { RoomRoute(goal: goal, points: $0, next: 1) }
    if let known { known.route = route }
    guard let route else { return nil }
    return stepAlong(world, from, route, obstacles, known, reach)
  }

  static func stepAlong(_ world: RoomWorld, _ from: RoomPoint, _ route: RoomRoute, _ obstacles: [Obstacle], _ selfBody: RoomBody?, _ reach: Double) -> RoomPoint? {
    let layout = world.layout
    var samples: [(p: RoomPoint, index: Int)] = []
    let first = max(1, route.next)
    if first < route.points.count {
      for i in first..<route.points.count {
        let a = i == first ? from : route.points[i - 1], b = route.points[i]
        for k in 1...4 {
          let t = Double(k) / 4
          samples.append((RoomPoint(x: lerp(a.x, b.x, t), d: lerp(a.d, b.d, t)), k == 4 ? i + 1 : i))
        }
      }
    }
    var best: (p: RoomPoint, index: Int)?
    for sample in samples {
      let far = distance(layout, from, sample.p)
      if far > reach * 1.001 { break }
      if far > reach * 0.15 && segmentClear(world, from, sample.p, obstacles, selfBody) { best = sample }
    }
    if let best {
      route.next = best.index
      return best.p
    }
    guard let head = samples.first?.p else { return nil }
    let short = RoomPoint(x: lerp(from.x, head.x, 0.5), d: lerp(from.d, head.d, 0.5))
    return distance(layout, from, short) > RoomConstants.arrived * 0.5 && segmentClear(world, from, short, obstacles, selfBody) ? short : nil
  }

  struct Grid {
    let b: RoomRect
    let cell: Double
    let cellD: Double
    let cols: Int
    let rows: Int

    init(_ layout: RoomLayout) {
      b = layout.bounds
      cell = layout.gap / 4
      cellD = cell / layout.aspect
      cols = max(2, Int(((b.x1 - b.x0) / cell).rounded(.up)) + 1)
      rows = max(2, Int(((b.d1 - b.d0) / cellD).rounded(.up)) + 1)
    }

    func at(_ i: Int, _ j: Int) -> RoomPoint {
      RoomPoint(x: min(b.x1, b.x0 + Double(i) * cell), d: min(b.d1, b.d0 + Double(j) * cellD))
    }

    func index(_ p: RoomPoint) -> (Int, Int) {
      (Int(clamp(JS.round((p.x - b.x0) / cell), 0, Double(cols - 1))), Int(clamp(JS.round((p.d - b.d0) / cellD), 0, Double(rows - 1))))
    }
  }

  static func gridPath(_ world: RoomWorld, _ from: RoomPoint, _ goal: RoomPoint, _ obstacles: [Obstacle], _ selfBody: RoomBody?) -> [RoomPoint]? {
    let grid = Grid(world.layout)
    let cols = grid.cols, rows = grid.rows
    let (si, sj) = grid.index(from)
    let (gi, gj) = grid.index(goal)
    var free: [Int: Bool] = [:]
    func isFree(_ i: Int, _ j: Int) -> Bool {
      let key = j * cols + i
      if (i == si && j == sj) || (i == gi && j == gj) { return true }
      if let value = free[key] { return value }
      let value = clearAt(world, grid.at(i, j), obstacles, selfBody)
      free[key] = value
      return value
    }
    let start = sj * cols + si
    let target = gj * cols + gi
    var g: [Int: Double] = [start: 0]
    var came: [Int: Int] = [:]
    var open = MinHeap()
    open.push(start, 0)
    func h(_ i: Int, _ j: Int) -> Double {
      let dx = Double(abs(i - gi)), dy = Double(abs(j - gj))
      return max(dx, dy) + (2.0.squareRoot() - 1) * min(dx, dy)
    }
    var closed = Set<Int>()
    while open.size > 0 {
      let key = open.pop()
      if key == target {
        var cells = [key]
        var cur = key
        while let prev = came[cur] {
          cur = prev
          cells.append(cur)
        }
        cells.reverse()
        var points = cells.map { grid.at($0 % cols, $0 / cols) }
        points[0] = from
        points[points.count - 1] = goal
        return points
      }
      if closed.contains(key) { continue }
      closed.insert(key)
      let ci = key % cols, cj = key / cols
      for di in -1...1 {
        for dj in -1...1 {
          if di == 0 && dj == 0 { continue }
          let ni = ci + di, nj = cj + dj
          if ni < 0 || nj < 0 || ni >= cols || nj >= rows || !isFree(ni, nj) { continue }
          if di != 0 && dj != 0 && (!isFree(ci + di, cj) || !isFree(ci, cj + dj)) { continue }
          let nk = nj * cols + ni
          let cost = g[key]! + (di != 0 && dj != 0 ? 2.0.squareRoot() : 1)
          if cost >= (g[nk] ?? .infinity) { continue }
          g[nk] = cost
          came[nk] = key
          open.push(nk, cost + h(ni, nj))
        }
      }
    }
    return nil
  }

  static func yieldHop(_ world: RoomWorld, _ body: RoomBody, _ making: RoomBody?) -> RoomPoint? {
    let layout = world.layout
    let obstacles = Steering.obstacles(world, body.id, body.point, layout.gap * RoomConstants.clearance)
    let way = making.map { wayOf(world, $0) }
    var best: RoomPoint?
    var bestScore = -Double.infinity
    let start = body.rand() * Double.pi * 2
    for k in 0..<8 {
      let angle = start + (Double(k) * Double.pi) / 4
      let p = RoomPoint(x: body.x + cos(angle) * RoomConstants.hop, d: body.d + (sin(angle) * RoomConstants.hop) / layout.aspect)
      if !inRect(layout.bounds, p) { continue }
      if !segmentClear(world, body.point, p, obstacles, body) { continue }
      var room = Double.infinity
      for o in obstacles { room = min(room, segmentDistance(layout, p, o.a, o.b)) }
      var off = 0.0
      if let way {
        off = .infinity
        for i in 1..<max(1, way.count) { off = min(off, segmentDistance(layout, p, way[i - 1], way[i])) }
      }
      let score = min(off, layout.gap * RoomConstants.clearance * 1.5) * 4 + room
      if score > bestScore {
        best = p
        bestScore = score
      }
    }
    return best
  }

  static func offTheWay(_ world: RoomWorld, _ body: RoomBody, _ other: RoomBody) -> RoomPoint? {
    let layout = world.layout
    let way = wayOf(world, other)
    let radius = layout.gap * RoomConstants.clearance
    func off(_ p: RoomPoint) -> Double {
      var far = distance(layout, p, way[way.count - 1])
      for i in 1..<max(1, way.count) { far = min(far, segmentDistance(layout, p, way[i - 1], way[i])) }
      return far
    }
    if off(body.point) >= radius * 1.5 { return nil }
    let grid = Grid(layout)
    let cols = grid.cols, rows = grid.rows
    func at(_ key: Int) -> RoomPoint { grid.at(key % cols, key / cols) }
    let start = Int(clamp(JS.round((body.d - grid.b.d0) / grid.cellD), 0, Double(rows - 1))) * cols
      + Int(clamp(JS.round((body.x - grid.b.x0) / grid.cell), 0, Double(cols - 1)))
    let obstacles = Steering.obstacles(world, body.id, body.point, radius)
    var seen: Set<Int> = [start]
    var queue = [start]
    var q = 0
    while q < queue.count && q < 800 {
      let key = queue[q]
      let p = at(key)
      if key != start && off(p) >= radius * 1.3 { return p }
      let ci = key % cols, cj = key / cols
      for (di, dj) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
        let ni = ci + di, nj = cj + dj
        if ni < 0 || nj < 0 || ni >= cols || nj >= rows { continue }
        let nk = nj * cols + ni
        if seen.contains(nk) { continue }
        seen.insert(nk)
        if clearAt(world, at(nk), obstacles, body) { queue.append(nk) }
      }
      q += 1
    }
    return nil
  }

  static func askToMakeWay(_ world: RoomWorld, _ body: RoomBody, _ now: Double) -> Bool {
    let layout = world.layout
    var asked = false
    for other in world.bodies {
      if other.id == body.id || other.hop != nil || other.makeWay != nil || seated(world, other) || other.pastime?.spot != nil || body.makeWay?.for == other.id {
        continue
      }
      guard let goal = world.goals[other.id],
            distance(layout, other.point, goal) < RoomConstants.arrived,
            distance(layout, body.point, other.point) <= layout.gap * RoomConstants.clearance * 4 else { continue }
      guard let spot = offTheWay(world, other, body) else { continue }
      other.makeWay = RoomMakeWay(for: body.id, at: spot, until: now + RoomConstants.makeWayMs)
      other.departAt = now
      asked = true
    }
    return asked
  }

  static func wayOf(_ world: RoomWorld, _ body: RoomBody) -> [RoomPoint] {
    let goal = world.goals[body.id] ?? body.point
    let from = body.hop?.to ?? body.point
    if let route = body.route, distance(world.layout, route.goal, goal) < RoomConstants.arrived {
      return [from] + route.points[min(route.points.count, max(1, route.next))...]
    }
    return gridPath(world, from, goal, [], body) ?? [from, goal]
  }

  static func rightOfWay(_ world: RoomWorld, _ body: RoomBody) -> RoomBody? {
    let layout = world.layout
    var best: RoomBody?
    var bestFar = layout.gap * RoomConstants.clearance * 3
    for other in world.bodies {
      if !JS.codeUnitLess(other.id, body.id) { continue }
      guard let goal = world.goals[other.id] else { continue }
      if other.hop == nil && distance(layout, other.point, goal) < RoomConstants.arrived { continue }
      let far = distance(layout, body.point, other.point)
      if far < bestFar {
        best = other
        bestFar = far
      }
    }
    return best
  }

  static func easedReach(_ hops: Int, _ remaining: Double) -> Double {
    let start = hops == 0 ? 0.5 : hops == 1 ? 0.75 : 1
    let end = remaining < RoomConstants.hop * 1.6 ? max(0.5, (remaining * 0.6) / RoomConstants.hop) : 1
    return RoomConstants.hop * min(start, end)
  }
}

struct MinHeap {
  private var keys: [Int] = []
  private var costs: [Double] = []
  var size: Int { keys.count }

  mutating func push(_ key: Int, _ cost: Double) {
    var i = keys.count
    keys.append(key)
    costs.append(cost)
    while i > 0 {
      let parent = (i - 1) >> 1
      if costs[parent] <= cost { break }
      keys[i] = keys[parent]
      costs[i] = costs[parent]
      i = parent
    }
    keys[i] = key
    costs[i] = cost
  }

  mutating func pop() -> Int {
    let top = keys[0]
    let lastKey = keys.removeLast()
    let lastCost = costs.removeLast()
    let n = keys.count
    if n > 0 {
      var i = 0
      while true {
        let l = 2 * i + 1
        if l >= n { break }
        let r = l + 1
        let c = r < n && costs[r] < costs[l] ? r : l
        if costs[c] >= lastCost { break }
        keys[i] = keys[c]
        costs[i] = costs[c]
        i = c
      }
      keys[i] = lastKey
      costs[i] = lastCost
    }
    return top
  }
}
