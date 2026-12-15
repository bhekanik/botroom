import BotroomFaces
import Foundation
import Testing
@testable import BotroomRoom

@Suite struct SimParityTests {
  @Test func createWorldMatchesTheWeb() throws {
    for run in try fixture("steps").array {
      let bots = run["bots"].array.map { RoomBotInput(id: $0["id"].string!, state: ActivityState(rawValue: $0["state"].string!)!) }
      let world = RoomSim.createWorld(RoomLayout(run["size"].size), bots, now: run["createdAt"].double, lights: run["lights"].bool)
      var worst = 0.0
      var out: [Mismatch] = []
      compare(run["start"], Encode.world(world), run["name"].string!, worst: &worst, into: &out)
      #expect(out.isEmpty, "\(out.prefix(8))")
    }
  }

  @Test func everyRecordedStepMatchesTheWeb() throws {
    var steps = 0
    var worst = 0.0
    var failures: [Mismatch] = []
    for run in try fixture("steps").array {
      let name = run["name"].string!
      for block in run["blocks"].array {
        var before = block["before"]
        for record in block["steps"].array {
          let world = Restore.world(before)
          let now = record["now"].double
          for want in record["lights"].array { RoomLamp.setLights(world, want: want.bool, now: now) }
          let sync = record["sync"]
          if !sync.isNull {
            world.layout = RoomLayout(sync["size"].size)
            world.still = sync["still"].bool
            RoomSim.syncBots(world, Restore.inputs(sync["bots"]), now: now)
          }
          RoomSim.step(world, now)
          let label = "\(name)#\(record["i"].int)"
          compare(record["after"], Encode.world(world), label, worst: &worst, into: &failures)
          if !record["poses"].isNull {
            compare(record["poses"], .arr(RoomSim.poses(world, now + 9).map(Encode.pose)), label + ".poses", worst: &worst, into: &failures)
          }
          compare(record["wake"], .num(RoomSim.nextWake(world, now)), label + ".wake", worst: &worst, into: &failures)
          before = record["after"]
          steps += 1
        }
      }
    }
    print("BotroomRoom parity: \(steps) single steps, worst error \(worst)")
    #expect(steps == 300)
    #expect(failures.isEmpty, "\(failures.count) mismatches: \(failures.prefix(12))")
  }

  @Test func longRunsStayWithinOnePointOfTheWeb() throws {
    for run in try fixture("steps").array {
      let name = run["name"].string!
      let result = Replay(run).go()
      print("BotroomRoom S512 \(name): \(result.steps) steps, \(result.samples) samples, worst \(result.worst) pt")
      #expect(result.steps == run["run"]["steps"].int, "\(name) took a different number of steps")
      #expect(result.worst <= 1, "\(name) drifted \(result.worst) pt from the web")
      #expect(result.missing.isEmpty, "\(name): \(result.missing.prefix(4))")
    }
  }
}

struct Replay {
  let run: Value

  init(_ run: Value) { self.run = run }

  struct Bot { var id: String; var state: ActivityState; var with: String? }

  static func inputs(_ bots: [Bot]) -> [RoomBotInput] {
    let ids = Set(bots.map(\.id))
    return bots.map { b in
      RoomBotInput(id: b.id, state: b.state, with: b.with.flatMap { ids.contains($0) && $0 != b.id ? $0 : nil })
    }
  }

  func go() -> (steps: Int, samples: Int, worst: Double, missing: [String]) {
    var bots = run["bots"].array.map { Bot(id: $0["id"].string!, state: ActivityState(rawValue: $0["state"].string!)!, with: nil) }
    var size = run["size"].size
    var still = false
    let t0 = run["createdAt"].double
    let world = RoomSim.createWorld(RoomLayout(size), Self.inputs(bots), now: t0, lights: run["lights"].bool)
    let spec = run["run"]
    let frame = spec["frame"].double
    let end = spec["end"].double
    var pick = Mulberry32(seed: UInt32(spec["pickSeed"].double))
    let events = spec["events"].array
    let samples = spec["samples"].array
    var nextEvent = 0
    var nextSample = t0
    var sampleIndex = 0
    var t = t0 + frame
    var i = 0
    var worst = 0.0
    var missing: [String] = []
    while t <= end {
      var ops: [Value] = []
      while nextEvent < events.count && events[nextEvent]["at"].double <= t {
        ops += events[nextEvent]["ops"].array
        nextEvent += 1
      }
      var changed = false
      for op in ops {
        switch op["op"].string {
        case "state":
          bots = bots.map { $0.id == op["id"].string ? Bot(id: $0.id, state: ActivityState(rawValue: op["state"].string!)!, with: op["with"].string) : $0 }
          changed = true
        case "add":
          bots.append(Bot(id: op["id"].string!, state: ActivityState(rawValue: op["state"].string!)!, with: nil))
          changed = true
        case "remove":
          bots.removeAll { $0.id == op["id"].string }
          changed = true
        case "lights": RoomLamp.setLights(world, want: op["want"].bool, now: t)
        case "still":
          still = op["value"].bool
          changed = true
        case "resize":
          size = op["size"].size
          changed = true
        default: break
        }
      }
      if changed {
        world.layout = RoomLayout(size)
        world.still = still
        RoomSim.syncBots(world, Self.inputs(bots), now: t)
      }
      RoomSim.step(world, t)
      if t >= nextSample {
        if sampleIndex < samples.count {
          let expected = samples[sampleIndex]
          if expected["i"].int != i { missing.append("sample \(sampleIndex) at step \(i), web at \(expected["i"].int)") }
          let base = Room.botSize(size)
          let mine = Dictionary(uniqueKeysWithValues: RoomSim.poses(world, t).map { p -> (String, (Double, Double)) in
            let proj = Room.project(p.x, p.d, size)
            let drawn = base * proj.scale
            let feet = proj.py - p.raise * drawn
            return (p.id, (proj.px, feet - p.lift * drawn * 0.55))
          })
          for point in expected["points"].array {
            let id = point.array[0].string!
            guard let at = mine[id] else { missing.append("\(id) at step \(i)"); continue }
            worst = max(worst, abs(at.0 - point.array[1].double), abs(at.1 - point.array[2].double))
          }
        }
        sampleIndex += 1
        nextSample += 2000
      }
      i += 1
      let wake = RoomSim.nextWake(world, t)
      let event = nextEvent < events.count ? events[nextEvent]["at"].double : .infinity
      let step = still ? 1000 : frame * (pick.next() < 0.15 ? 2 : 1)
      t = wake <= t ? t + step : max(t + frame, min(wake, event, t + 1000))
    }
    if sampleIndex != samples.count { missing.append("\(sampleIndex) samples, web \(samples.count)") }
    return (i, sampleIndex, worst, missing)
  }
}
