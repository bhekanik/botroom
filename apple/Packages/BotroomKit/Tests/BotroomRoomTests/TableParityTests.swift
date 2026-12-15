import BotroomFaces
import Foundation
import Testing
@testable import BotroomRoom

private func rect(_ r: RoomRect) -> Value {
  var o: [String: Value] = ["x0": .num(r.x0), "x1": .num(r.x1), "d0": .num(r.d0), "d1": .num(r.d1)]
  if let spot = r.spot { o["spot"] = .str(spot) }
  return .obj(o)
}

private func spot(_ s: RoomSpot) -> Value {
  .obj(["id": .str(s.id), "pastime": .str(s.pastime.rawValue), "x": .num(s.x), "d": .num(s.d), "dir": .num(Double(s.dir)), "raise": .num(s.raise)])
}

private func zones<T>(_ table: [SeatZone: [T]], _ each: (T) -> Value) -> Value {
  .obj(Dictionary(uniqueKeysWithValues: SeatZone.allCases.map { ($0.rawValue, Value.arr((table[$0] ?? []).map(each))) }))
}

private func box(_ b: SceneBox) -> Value {
  .obj(["left": .num(b.left), "top": .num(b.top), "width": .num(b.width), "height": .num(b.height), "z": .num(Double(b.z))])
}

private func check(_ expected: Value, _ actual: Value, _ path: String, tolerance: Double = 1e-9) -> [Mismatch] {
  var worst = 0.0
  var out: [Mismatch] = []
  compare(expected, actual, path, tolerance: tolerance, worst: &worst, into: &out)
  return out
}

@Suite struct TableParityTests {
  @Test func layoutsMatchTheWeb() throws {
    var failures: [Mismatch] = []
    for entry in try fixture("layouts").array {
      let size = entry["size"].size
      let layout = RoomLayout(size)
      let label = "\(Int(size.w))x\(Int(size.h))"
      #expect(size.isCompact == entry["compact"].bool)
      let facing = Value.obj(Dictionary(uniqueKeysWithValues: layout.facing.map { ($0.key.rawValue, Value.num(Double($0.value))) }))
      failures += check(.obj(["bounds": entry["bounds"], "floor": entry["floor"], "aspect": entry["aspect"], "gap": entry["gap"], "facing": entry["facing"], "botSize": entry["botSize"]]),
                        .obj(["bounds": rect(layout.bounds), "floor": rect(layout.floor), "aspect": .num(layout.aspect), "gap": .num(layout.gap), "facing": facing, "botSize": .num(Room.botSize(size))]), label)
      for a in entry["arrangements"].array {
        let c = a["counts"]
        let counts = SeatCounts(work: c["work"].int, lounge: c["lounge"].int, nook: c["nook"].int, edge: c["edge"].int)
        let mine = layout.arrange(counts)
        let seat = { (s: Seat) in Value.obj(["x": .num(s.x), "d": .num(s.d), "row": .num(Double(s.row)), "raise": .num(s.raise)]) }
        let row = { (r: FurnitureRow) in Value.obj(["d": .num(r.d), "x0": .num(r.x0), "x1": .num(r.x1), "seats": .num(Double(r.seats))]) }
        let laptops: [Value] = (mine.seats[.work] ?? []).map { s in
          let at = Room.project(s.x, s.d, size)
          return box(Room.laptop(at: at, drawn: Room.botSize(size) * at.scale, size: size, seat: s))
        }
        let actual = Value.obj([
          "counts": c, "seats": zones(mine.seats, seat), "rows": zones(mine.rows, row), "blocked": .arr(mine.blocked.map(rect)),
          "spots": .arr(mine.spots.map(spot)), "lamp": mine.lamp.map { .obj(["x": .num($0.x), "d": .num($0.d)]) } ?? .null,
          "deskTops": .arr((mine.rows[.work] ?? []).map { .num(Room.deskTop($0.d, size)) }),
          "lampX": (mine.rows[.nook]?.first).map { .num(Room.lampAt($0, size)) } ?? .null,
          "laptops": .arr(laptops),
        ])
        failures += check(a, actual, label + ".arrange")
      }
      let props = Room.pastimeProps(size)
      failures += check(entry["props"], .obj([
        "spots": .arr(props.spots.map(spot)), "blocked": .arr(props.blocked.map(rect)), "counter": .bool(props.counter),
        "poufs": .arr(props.poufs.map(spot)), "armchair": props.armchair.map(spot) ?? .null, "cushion": props.cushion.map(spot) ?? .null,
      ]), label + ".props")
      for p in entry["projections"].array {
        let proj = Room.project(p["x"].double, p["d"].double, size)
        failures += check(p, .obj(["x": p["x"], "d": p["d"], "px": .num(proj.px), "py": .num(proj.py), "scale": .num(proj.scale), "z": .num(Double(proj.z)),
                                   "drawn": .num(Room.drawnAt(p["d"].double, size))]), label + ".project")
      }
      for w in entry["windows"].array {
        let kind = WindowKind(rawValue: w["kind"].string!)!
        let b = Room.windowBox(kind, size)
        failures += check(w, .obj(["kind": w["kind"], "left": .num(b.left), "top": .num(b.top), "width": .num(b.width), "height": .num(b.height), "cx": .num(b.cx)]), label + ".window")
      }
    }
    #expect(failures.isEmpty, "\(failures.count): \(failures.prefix(10))")
  }

  @Test func skyMatchesTheWebInEveryZone() throws {
    var failures: [String] = []
    let cases = try fixture("sky")["cases"].array
    for c in cases {
      let zone = try #require(TimeZone(identifier: c["zone"].string!))
      let instant = c["instant"].double
      let sky = Daylight.skyAt(instant, zone)
      let web = c["sky"]
      let day = Daylight.localDay(instant, zone)
      let same = sky.phase.rawValue == web["phase"].string && sky.light == web["light"].double && sky.lamps == web["lamps"].bool
        && sky.disc.rawValue == web["disc"]["kind"].string && sky.discX == web["disc"]["x"].double && sky.discY == web["disc"]["y"].double
        && day == c["day"].int && RoomLook.forDay(day).rawValue == c["room"].string
      if !same { failures.append("\(c["zone"]) \(Date(timeIntervalSince1970: instant / 1000)): web \(web) day \(c["day"]) \(c["room"]), swift \(sky) day \(day)") }
    }
    #expect(cases.count == 12 * 6 * 24)
    #expect(failures.isEmpty, "\(failures.count): \(failures.prefix(6))")
  }

  @Test func bubblesLandWhereTheWebPutsThem() throws {
    var failures: [Mismatch] = []
    for (n, c) in try fixture("bubbles")["cases"].array.enumerated() {
      let requests = c["requests"].array.map { r in
        BubbleRequest(id: r["id"].string!, kind: BubbleKind(rawValue: r["kind"].string!)!, priority: r["priority"].int, anchorX: r["anchorX"].double,
                      headY: r["headY"].double, drawn: r["drawn"].double, width: r["width"].double, height: r["height"].double)
      }
      let heads = c["heads"].array.map { HeadBox(id: $0["id"].string!, left: $0["left"].double, top: $0["top"].double, right: $0["right"].double, bottom: $0["bottom"].double) }
      let placed = BubbleLayout.place(requests, size: c["size"].size, faces: heads)
      let actual = Value.arr(placed.map { p in
        .obj(["id": .str(p.request.id), "mode": .str(p.mode.rawValue), "left": .num(p.left), "top": .num(p.top), "tailX": .num(p.tailX), "tailVisible": .bool(p.tailVisible)])
      })
      failures += check(c["placed"], actual, "case \(n)")
    }
    #expect(failures.isEmpty, "\(failures.prefix(10))")
  }

  @Test func thePhoneShowsTheSameTenBots() throws {
    for c in try fixture("visible")["cases"].array {
      let states = c["states"].array.map { ActivityState(rawValue: $0.string!)! }
      let bots = states.enumerated().map { (id: "b\($0.offset)", state: $0.element) }
      let max = c["max"].isNull ? nil : c["max"].int
      let result = RoomRoster.visible(bots, max: max, id: \.id, state: \.state)
      #expect(result.shown.map(\.id) == c["shown"].array.map { $0.string! })
      #expect(result.hidden == c["hidden"].int)
    }
  }

  @Test func behaviourBubblesAndWordsMatchTheWeb() throws {
    let file = try fixture("behaviour")
    for b in file["behaviour"].array {
      let mine = RoomBehaviour.of(ActivityState(rawValue: b["state"].string!)!)
      #expect(mine.zone.rawValue == b["zone"].string && mine.facesViewer == b["facesViewer"].bool && mine.bubble?.rawValue == b["bubble"].string
        && mine.attention == b["attention"].bool && mine.dim == b["dim"].bool && mine.sits == b["sits"].bool && mine.slumps == b["slumps"].bool
        && mine.laptop == b["laptop"].bool && mine.wanders == b["wanders"].bool, "\(b)")
    }
    for t in file["text"].array {
      #expect(RoomBehaviour.bubbleText(ActivityState(rawValue: t["state"].string!)!, label: t["label"].string!) == t["text"].string)
    }
    for k in file["kinds"].array {
      let kind = RoomBehaviour.bubbleKind(state: ActivityState(rawValue: k["state"].string!)!, with: k["with"].string, settled: k["settled"].bool)
      #expect(kind?.rawValue == k["kind"].string, "\(k)")
    }
  }

  @Test func idsSortAsTheWebSortsThem() throws {
    let file = try fixture("order")
    let ids = file["ids"].array.map { $0.string! }
    #expect(ids.sorted { JS.localeCompare($0, $1) < 0 } == file["sorted"].array.map { $0.string! })
    for pair in file["pairs"].array {
      let a = pair.array[0].string!, b = pair.array[1].string!
      #expect(JS.localeCompare(a, b) == pair.array[2].int, "\(a) vs \(b)")
    }
  }
}
