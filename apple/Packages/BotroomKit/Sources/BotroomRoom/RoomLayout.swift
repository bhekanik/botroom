import Foundation

public struct SceneSize: Equatable, Hashable, Sendable {
  public var w: Double
  public var h: Double
  public init(w: Double, h: Double) { (self.w, self.h) = (w, h) }
  public var isCompact: Bool { h < 420 }
}

public struct Projection: Equatable, Sendable {
  public var px: Double
  public var py: Double
  public var scale: Double
  public var z: Int
}

public struct SceneBox: Equatable, Sendable {
  public var left: Double
  public var top: Double
  public var width: Double
  public var height: Double
  public var z: Int
}

public struct PastimeProps: Equatable, Sendable {
  public var spots: [RoomSpot]
  public var blocked: [RoomRect]
  public var counter: Bool
  public var poufs: [RoomSpot]
  public var armchair: RoomSpot?
  public var cushion: RoomSpot?
}

public struct RoomLayout: Equatable, Sendable {
  public let size: SceneSize
  public let bounds: RoomRect
  public let floor: RoomRect
  public let aspect: Double
  public let gap: Double
  public let facing: [SeatZone: Int]
  let passage: Double
  let pitch: Double
  let overhang: Double
  let props: PastimeProps

  public static func == (a: RoomLayout, b: RoomLayout) -> Bool { a.size == b.size }

  public init(_ size: SceneSize) {
    let band = Room.band(size)
    self.size = size
    bounds = RoomRect(x0: 0, x1: 1, d0: 0, d1: 1)
    floor = RoomRect(x0: 0.08, x1: 0.8, d0: 0.5, d1: 0.97)
    aspect = (band.bottom - band.top) / Room.span(size.w)
    gap = Room.gapOf(size)
    facing = [.lounge: 1, .nook: -1, .edge: -1]
    props = Room.pastimeProps(size)
    passage = max(gap * 1.6, 2 * RoomConstants.clearance * gap * 1.08)
    pitch = gap + passage
    overhang = min(0.035, passage / 2 - gap * 0.2)
  }

  public func arrange(_ counts: SeatCounts) -> Arrangement {
    var seats: [SeatZone: [Seat]] = [.work: [], .lounge: [], .nook: [], .edge: []]
    var rows: [SeatZone: [FurnitureRow]] = [.work: [], .lounge: [], .nook: [], .edge: []]
    var blocked: [RoomRect] = []

    var left = counts.work
    for (r, d) in Room.work.rows.enumerated() {
      let right = r == 0 ? Room.work.backRight : Room.work.frontRight
      let pairs = max(1, Int(((right - Room.work.x - gap) / pitch + 1e-9).rounded(.down)) + 1)
      var p = 0
      while p < pairs && (left > 0 || (r == 0 && p == 0)) {
        let x = Room.work.x + Double(p) * pitch
        let k = min(2, max(0, left))
        for i in 0..<k { seats[.work]!.append(Seat(x: x + Double(i) * gap, d: d, row: r, raise: 0)) }
        left -= k
        let deskD = d + Room.deskAhead
        let x0 = x - overhang
        let x1 = x + gap + overhang
        rows[.work]!.append(FurnitureRow(d: deskD, x0: x0, x1: x1, seats: k))
        blocked.append(RoomRect(x0: x0, x1: x1, d0: deskD - 0.035, d1: deskD + 0.02))
        p += 1
      }
    }

    let sofa = min(counts.lounge, Room.seatsIn(Room.lounge.x, Room.lounge.right, gap))
    for i in 0..<sofa { seats[.lounge]!.append(Seat(x: Room.lounge.x + Double(i) * gap, d: Room.lounge.d, row: 0, raise: 0.08)) }
    rows[.lounge]!.append(FurnitureRow(d: Room.lounge.d, x0: Room.lounge.x - 0.06, x1: Room.lounge.x + Double(max(sofa, 2) - 1) * gap + 0.06, seats: sofa))

    let nook = min(counts.nook, Room.seatsIn(Room.nook.left, Room.nook.right, gap))
    for i in 0..<nook { seats[.nook]!.append(Seat(x: Room.nook.right - Double(i) * gap, d: Room.nook.d, row: 0, raise: 0)) }
    rows[.nook]!.append(FurnitureRow(d: Room.nook.d, x0: Room.nook.right - Double(max(nook, 1) - 1) * gap - 0.055, x1: Room.nook.right + 0.055, seats: nook))

    let edge = min(counts.edge, Room.edge.d.count)
    for i in 0..<edge { seats[.edge]!.append(Seat(x: Room.edge.x, d: Room.edge.d[i], row: 0, raise: 0)) }

    var lamp: RoomPoint?
    if let first = rows[.nook]!.first {
      let at = RoomPoint(x: Room.lampAt(first, size), d: Room.nook.d - 0.1)
      lamp = at
      blocked.append(RoomRect(x0: at.x - gap * 0.12, x1: at.x + gap * 0.12, d0: Room.nook.d - 0.13, d1: Room.nook.d - 0.07))
    }
    return Arrangement(seats: seats, rows: rows, blocked: blocked + props.blocked, spots: props.spots, lamp: lamp)
  }
}

public enum Room {
  public static let floorLine = 0.44
  public static let deskAhead = 0.12
  static let work = (x: 0.14, backRight: 0.5, frontRight: 0.62, rows: [0.3, 0.56, 0.82])
  public static let lounge = (x: 0.56, right: 0.89, d: 0.07, window: 0.65)
  public static let nook = (right: 0.94, left: 0.7, d: 0.7)
  public static let edge = (x: 0.972, d: [0.32, 0.12])
  public static let counter = (x0: 0.0, x1: 0.09, d: 0.95, spot: 0.8)
  static let windowSpot = RoomPoint(x: 0.64, d: 0.4)
  public static let tv = (x: 0.94, d: 0.96)
  static let armchair = RoomPoint(x: 0.6, d: 0.95)
  static let cushion = RoomPoint(x: 0.57, d: 0.64)
  public static let bubbleZ = 3000

  public static func depthZ(_ d: Double) -> Int { 10 + Int(JS.round(d * 1000)) }

  static func band(_ size: SceneSize) -> (top: Double, bottom: Double) {
    (size.h * floorLine + size.h * 0.035, size.h * 0.93)
  }

  static func span(_ w: Double) -> Double { w * 0.94 }

  public static func pxAt(_ x: Double, _ w: Double) -> Double { w * 0.03 + x * span(w) }

  public static func project(_ x: Double, _ d: Double, _ size: SceneSize) -> Projection {
    let (top, bottom) = band(size)
    return Projection(px: pxAt(x, size.w), py: top + d * (bottom - top), scale: 0.55 + 0.45 * d, z: depthZ(d))
  }

  public static func botSize(_ size: SceneSize) -> Double {
    clamp(min(size.h * 0.095, size.w * 0.068), 34, 84)
  }

  public static func drawnAt(_ d: Double, _ size: SceneSize) -> Double { botSize(size) * project(0, d, size).scale }

  static func gapOf(_ size: SceneSize) -> Double {
    (botSize(size) * (size.isCompact ? 1.3 : 1.12)) / span(size.w)
  }

  public static func pastimeProps(_ size: SceneSize) -> PastimeProps {
    let gap = gapOf(size)
    let compact = size.isCompact
    var spots: [RoomSpot] = []
    var blocked: [RoomRect] = []
    if !compact {
      spots.append(RoomSpot(id: "tea", pastime: .tea, x: 0.045, d: counter.spot, dir: 1, raise: 0))
      blocked.append(RoomRect(x0: counter.x0, x1: counter.x1, d0: counter.d - 0.04, d1: counter.d + 0.03))
    }
    spots.append(RoomSpot(id: "window", pastime: .window, x: windowSpot.x, d: windowSpot.d, dir: 1, raise: 0))
    blocked.append(RoomRect(x0: tv.x - 0.035, x1: tv.x + 0.035, d0: tv.d - 0.04, d1: tv.d + 0.04))
    var poufs: [RoomSpot] = []
    for i in 0..<(compact ? 1 : 2) {
      let pouf = RoomSpot(id: "tv-\(i)", pastime: .tv, x: tv.x - 0.11 - Double(i) * gap * 1.05, d: tv.d, dir: 1, raise: 0.1)
      poufs.append(pouf)
      blocked.append(core(pouf, gap))
    }
    spots.append(contentsOf: poufs)
    let chair: RoomSpot? = compact ? nil : RoomSpot(id: "armchair", pastime: .read, x: armchair.x, d: armchair.d, dir: -1, raise: 0.1)
    if let chair {
      spots.append(chair)
      blocked.append(core(chair, gap))
    }
    let pillow = RoomSpot(id: "cushion", pastime: .nap, x: cushion.x, d: cushion.d, dir: -1, raise: 0)
    spots.append(pillow)
    blocked.append(core(pillow, gap))
    return PastimeProps(spots: spots, blocked: blocked, counter: !compact, poufs: poufs, armchair: chair, cushion: pillow)
  }

  static func core(_ spot: RoomSpot, _ gap: Double) -> RoomRect {
    RoomRect(x0: spot.x - gap * 0.25, x1: spot.x + gap * 0.25, d0: spot.d - 0.02, d1: spot.d + 0.02, spot: spot.id)
  }

  static func seatsIn(_ from: Double, _ to: Double, _ gap: Double) -> Int {
    max(1, Int(((to - from) / gap + 1e-9).rounded(.down)) + 1)
  }

  public static func deskTop(_ deskD: Double, _ size: SceneSize) -> Double {
    let seatD = deskD - deskAhead
    return project(0, seatD, size).py - drawnAt(seatD, size) * 0.22
  }

  public static func lampAt(_ row: FurnitureRow, _ size: SceneSize) -> Double {
    let footprint = botSize(size) * (0.8 + 0.2 * nook.d)
    return row.x0 - (footprint * 0.55) / span(size.w)
  }

  public static func laptop(at: Projection, drawn: Double, size: SceneSize, seat: Seat) -> SceneBox {
    let width = drawn * 0.56
    let height = drawn * 0.36
    let deskD = seat.d + deskAhead
    return SceneBox(left: at.px - width / 2, top: deskTop(deskD, size) - height + 2, width: width, height: height, z: depthZ(deskD) + 2)
  }

  public static func windowBox(_ kind: WindowKind, _ size: SceneSize) -> (left: Double, top: Double, width: Double, height: Double, cx: Double) {
    let w = size.w, h = size.h
    let floorLine = h * Self.floorLine
    let (width, ratio): (Double, Double) = switch kind {
    case .tall: (min(w * 0.12, h * 0.19), 1.85)
    case .wide: (min(w * 0.26, h * 0.4), 0.62)
    case .grid: (min(w * 0.2, h * 0.3), 1.05)
    case .arch: (min(w * 0.17, h * 0.26), 1.3)
    }
    let height = width * ratio
    let cx = pxAt(lounge.window, w)
    return (cx - width / 2, floorLine - height - h * 0.075, width, height, cx)
  }
}
