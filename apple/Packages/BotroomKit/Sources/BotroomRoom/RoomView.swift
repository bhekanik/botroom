import BotroomFaces
import SwiftUI

public struct RoomHeader: Equatable, Sendable {
  public var title: String?
  public var summary: String
  public init(title: String?, summary: String) { (self.title, self.summary) = (title, summary) }

  public static func summary(_ bots: [RoomBot], needs: Int) -> String {
    let busy = bots.filter { [.working, .writing, .thinking].contains($0.state) }.count
    let dreaming = bots.filter { $0.state == .dreaming }.count
    var parts: [String] = []
    if needs > 0 { parts.append("\(needs) \(needs == 1 ? "thing needs" : "things need") you") }
    if busy > 0 { parts.append("\(busy) working") }
    if dreaming > 0 { parts.append("\(dreaming) dreaming") }
    return parts.isEmpty ? "Everyone is free" : parts.joined(separator: " · ")
  }
}

public struct RoomView: View {
  let bots: [RoomBot]
  let timeZone: TimeZone?
  let paused: Bool
  let header: RoomHeader?
  let hidden: Int
  let chrome: RoomChrome
  let instant: Date?
  let open: (String) -> Void

  public init(bots: [RoomBot], timeZone: TimeZone?, paused: Bool, header: RoomHeader? = nil, hidden: Int = 0, chrome: RoomChrome = .standard,
              instant: Date? = nil, open: @escaping (String) -> Void) {
    (self.bots, self.timeZone, self.paused, self.header, self.hidden, self.chrome, self.instant, self.open) =
      (bots, timeZone, paused, header, hidden, chrome, instant, open)
  }

  public var body: some View {
    TimelineView(.periodic(from: .now, by: 300)) { timeline in
      let now = instant ?? timeline.date
      let zone = Daylight.usableZone(timeZone?.identifier)
      let ms = now.timeIntervalSince1970 * 1000
      RoomStage(bots: bots, sky: Daylight.skyAt(ms, zone), look: RoomLook.forDay(Daylight.localDay(ms, zone)), paused: paused, header: header,
                hidden: hidden, chrome: chrome, open: open)
    }
  }
}

struct RoomStage: View {
  let bots: [RoomBot]
  let sky: Sky
  let look: RoomLook
  let paused: Bool
  let header: RoomHeader?
  let hidden: Int
  let chrome: RoomChrome
  let open: (String) -> Void
  @State private var model = RoomModel()
  @State private var revision = 0
  @State private var announced: [String: ActivityState] = [:]
  @ReducedMotion private var reduceMotion
  @Environment(\.colorScheme) private var scheme
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    let conditions = FaceConditions.shared
    let still = paused || reduceMotion || conditions.lowPower || conditions.thermal == .serious || conditions.thermal == .critical
    let hiddenScene = scenePhase == .background
    GeometryReader { geo in
      let size = SceneSize(w: Double(geo.size.width), h: Double(geo.size.height))
      if size.w > 0 && size.h > 0 {
        let metrics = RoomBubbleMetrics(compact: size.isCompact, fontSize: bubbleFont(size), fontName: chrome.fontName)
        TimelineView(RoomSchedule(model: model, frameMs: 1000 / 60, frozen: still || hiddenScene, revision: revision)) { timeline in
          let frame = model.frame(now: FaceClock.ms(timeline.date), size: size, bots: bots, still: still, lamps: sky.lamps, measure: metrics.size)
          stage(frame, metrics: metrics, still: still || hiddenScene)
        }
      }
    }
    .clipped()
    .onChange(of: bots) { _, next in
      revision &+= 1
      announce(next)
    }
    .onChange(of: still) { revision &+= 1 }
    .onChange(of: sky.lamps) { revision &+= 1 }
    .onAppear { announced = Dictionary(uniqueKeysWithValues: bots.map { ($0.id, $0.state) }) }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(Text("Room"))
    .accessibilityIdentifier("room")
  }

  private func bubbleFont(_ size: SceneSize) -> Double { size.isCompact ? 12 : 13 }

  @ViewBuilder private func stage(_ frame: RoomFrame, metrics: RoomBubbleMetrics, still: Bool) -> some View {
    let light = RoomLight(look: look, sky: sky, dark: scheme == .dark, lightsOn: frame.lightsOn)
    let layers = RoomLayers.of(frame.size, frame.arrangement, light)
    ZStack(alignment: .topLeading) {
      ForEach(layers.layers, id: \.z) { layer in
        RoomLayerCanvas(layer: layer, key: layers.key, still: still).equatable()
          .zIndex(Double(layer.z))
      }
      ForEach(frame.sprites, id: \.bot.id) { sprite in
        RoomBotSprite(sprite: sprite, base: frame.base, light: light, still: still, open: open)
          .zIndex(Double(sprite.z) + 0.5)
        if let laptop = sprite.laptop {
          RoomLaptop(box: laptop, light: light).zIndex(Double(laptop.z) + 0.5)
        }
      }
      ForEach(frame.bubbles, id: \.bot.id) { bubble in
        RoomBubbleView(bubble: bubble, metrics: metrics, chrome: chrome, dark: scheme == .dark, still: still, open: open)
          .zIndex(Double(Room.bubbleZ + (10 - bubble.placed.request.priority)))
      }
      if let header {
        VStack(alignment: .leading, spacing: 2) {
          if let title = header.title {
            Text(title).font(.custom(chrome.fontName, size: 18, relativeTo: .headline).weight(.semibold))
              .foregroundStyle(light.headerIsDark ? Color(red: 0.941, green: 0.918, blue: 0.886) : Color(red: 0.133, green: 0.11, blue: 0.082))
          }
          Text(header.summary).font(.custom(chrome.fontName, size: 13, relativeTo: .subheadline))
            .foregroundStyle(light.headerIsDark ? Color(red: 0.78, green: 0.76, blue: 0.73) : Color(red: 0.28, green: 0.26, blue: 0.24))
            .accessibilityIdentifier("room.summary")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background((light.headerIsDark ? Color.black : Color.white).opacity(0.45), in: Capsule())
        .padding(.horizontal, 24)
        .padding(.top, 20)
        .allowsHitTesting(false)
        .zIndex(4000)
      }
      if hidden > 0 {
        Text("+\(hidden) more in the list")
          .font(.custom(chrome.fontName, size: 12, relativeTo: .caption))
          .foregroundStyle(chrome.muted)
          .padding(.horizontal, 8)
          .padding(.vertical, 2)
          .background(Capsule().fill((scheme == .dark ? Color.black : Color.white).opacity(0.8)))
          .frame(width: frame.size.w - 12, height: frame.size.h - 8, alignment: .bottomTrailing)
          .allowsHitTesting(false)
          .accessibilityIdentifier("room.more")
          .zIndex(4000)
      }
    }
    .frame(width: frame.size.w, height: frame.size.h, alignment: .topLeading)
  }

  private func announce(_ next: [RoomBot]) {
    let fresh = next.filter { $0.state == .needsYou && announced[$0.id] != nil && announced[$0.id] != .needsYou }
    announced = Dictionary(uniqueKeysWithValues: next.map { ($0.id, $0.state) })
    guard !fresh.isEmpty else { return }
    AccessibilityNotification.Announcement(fresh.map { "\($0.name): \($0.label)" }.joined(separator: ". ")).post()
  }
}

struct RoomSchedule: TimelineSchedule {
  let model: RoomModel
  let frameMs: Double
  let frozen: Bool
  let revision: Int

  func entries(from start: Date, mode: TimelineScheduleMode) -> Entries {
    Entries(model: model, frameMs: mode == .lowFrequency ? 1000 : frameMs, last: start, first: true, frozen: frozen)
  }

  struct Entries: Sequence, IteratorProtocol {
    let model: RoomModel
    let frameMs: Double
    var last: Date
    var first: Bool
    let frozen: Bool

    mutating func next() -> Date? {
      if first {
        first = false
        return last
      }
      if frozen { return nil }
      let now = FaceClock.ms(last)
      guard let due = model.nextDue(after: now, frameMs: frameMs) else { return nil }
      last = Date(timeIntervalSinceReferenceDate: Swift.max(due, now + frameMs) / 1000)
      return last
    }
  }
}

struct RoomLayer: Sendable {
  let z: Int
  let shapes: [RoomShape]
}

struct RoomLayers {
  let key: String
  let layers: [RoomLayer]

  @MainActor private static var cache: [String: RoomLayers] = [:]

  @MainActor static func of(_ size: SceneSize, _ arrangement: Arrangement, _ light: RoomLight) -> RoomLayers {
    let counts = SeatZone.allCases.map { "\(arrangement.seats[$0]?.count ?? 0):\(arrangement.rows[$0]?.count ?? 0)" }.joined(separator: ",")
    let sky = light.sky
    let key = "\(size.w)x\(size.h)|\(counts)|\(light.look.rawValue)|\(sky.phase.rawValue),\(sky.light),\(sky.disc.rawValue),\(sky.discX),\(sky.discY),\(sky.lamps)|\(light.dark)|\(light.lightsOn)"
    if let known = cache[key] { return known }
    let shapes = RoomSet.shapes(size, arrangement, light)
    let grouped = Dictionary(grouping: shapes, by: \.z).map { RoomLayer(z: $0.key, shapes: $0.value) }.sorted { $0.z < $1.z }
    let layers = RoomLayers(key: key, layers: grouped)
    if cache.count > 16 { cache.removeAll() }
    cache[key] = layers
    return layers
  }
}

struct RoomLayerCanvas: View, Equatable {
  let layer: RoomLayer
  let key: String

  let still: Bool

  nonisolated static func == (a: RoomLayerCanvas, b: RoomLayerCanvas) -> Bool {
    a.key == b.key && a.layer.z == b.layer.z && a.still == b.still
  }

  var body: some View {
    Group {
      if !still && layer.shapes.contains(where: { $0.ambient != nil || RoomAmbient.tvParts.contains($0.name) }) {
        TimelineView(.animation(minimumInterval: 1 / 30)) { time in
          canvas(RoomAmbient(at: time.date.timeIntervalSinceReferenceDate))
        }
      } else {
        canvas(nil)
      }
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }

  private func canvas(_ ambient: RoomAmbient?) -> some View {
    Canvas { context, _ in
      for shape in layer.shapes {
        var target = context
        if let ambient {
          ambient.draw(shape, in: &target)
        } else {
          shape.draw(in: &target)
        }
      }
    }
  }
}
