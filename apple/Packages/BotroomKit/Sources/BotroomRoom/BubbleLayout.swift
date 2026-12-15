import Foundation

public enum BubbleMode: String, Sendable { case full, mini, hidden }

public struct BubbleRequest: Equatable, Sendable {
  public var id: String
  public var kind: BubbleKind
  public var priority: Int
  public var anchorX: Double
  public var headY: Double
  public var drawn: Double
  public var width: Double
  public var height: Double

  public init(id: String, kind: BubbleKind, priority: Int, anchorX: Double, headY: Double, drawn: Double, width: Double, height: Double) {
    (self.id, self.kind, self.priority, self.anchorX, self.headY) = (id, kind, priority, anchorX, headY)
    (self.drawn, self.width, self.height) = (drawn, width, height)
  }
}

public struct PlacedBubble: Equatable, Sendable {
  public var request: BubbleRequest
  public var mode: BubbleMode
  public var left: Double
  public var top: Double
  public var tailX: Double
  public var tailVisible: Bool
}

public struct HeadBox: Equatable, Sendable {
  public var id: String
  public var left: Double
  public var top: Double
  public var right: Double
  public var bottom: Double
  public init(id: String, left: Double, top: Double, right: Double, bottom: Double) {
    (self.id, self.left, self.top, self.right, self.bottom) = (id, left, top, right, bottom)
  }
}

public enum BubbleLayout {
  public static let mini = 18.0
  static let edge = 6.0
  static let pad = 4.0
  public static let tail = 9.0
  public static let tailHalf = 10.0
  static let tailInset = 14.0
  static let decor: Set<BubbleKind> = [.wait, .sleep]

  struct R { var left, top, right, bottom: Double }

  static func overlaps(_ a: R, _ b: R, _ pad: Double = pad) -> Bool {
    a.left < b.right + pad && b.left < a.right + pad && a.top < b.bottom + pad && b.top < a.bottom + pad
  }

  public static func place(_ requests: [BubbleRequest], size: SceneSize, faces: [HeadBox] = []) -> [PlacedBubble] {
    let sorted = requests.sorted { a, b in
      if a.priority != b.priority { return a.priority < b.priority }
      if a.anchorX - b.anchorX != 0 { return a.anchorX - b.anchorX < 0 }
      return JS.localeCompare(a.id, b.id) < 0
    }
    var placed: [PlacedBubble] = []
    var taken: [R] = []
    for r in sorted {
      let others = faces.filter { $0.id != r.id }.map { R(left: $0.left, top: $0.top, right: $0.right, bottom: $0.bottom) }
      let clear = { (rect: R) in !taken.contains { overlaps(rect, $0) } && !others.contains { overlaps(rect, $0, 1) } }
      if let spot = findFull(r, size, clear) {
        taken.append(spot.rect)
        placed.append(PlacedBubble(request: r, mode: .full, left: spot.rect.left, top: spot.rect.top, tailX: spot.tailX, tailVisible: spot.tailVisible))
        continue
      }
      if !decor.contains(r.kind), let mini = findMini(r, size, clear) {
        taken.append(mini)
        placed.append(PlacedBubble(request: r, mode: .mini, left: mini.left, top: mini.top, tailX: 0, tailVisible: false))
        continue
      }
      if r.kind == .speech {
        let mini = findMini(r, size, { rect in !taken.contains { overlaps(rect, $0) } }, wide: true) ?? findMini(r, size, { _ in true })!
        taken.append(mini)
        placed.append(PlacedBubble(request: r, mode: .mini, left: mini.left, top: mini.top, tailX: 0, tailVisible: false))
        continue
      }
      placed.append(PlacedBubble(request: r, mode: .hidden, left: 0, top: 0, tailX: 0, tailVisible: false))
    }
    return placed
  }

  static func findFull(_ r: BubbleRequest, _ size: SceneSize, _ clear: (R) -> Bool) -> (rect: R, tailX: Double, tailVisible: Bool)? {
    let w = max(r.width, 1)
    let h = max(r.height, 1)
    if w > size.w - edge * 2 { return nil }
    let reach = max(0, w / 2 - tailInset - tailHalf)
    let shifts = [0, reach * 0.5, -reach * 0.5, reach, -reach]
    for lift in [0, h * 0.6] {
      for shift in shifts {
        let left = clamp(r.anchorX - w / 2 + shift, edge, size.w - w - edge)
        let top = r.headY - h - tail - lift
        if top < edge { continue }
        let rect = R(left: left, top: top, right: left + w, bottom: top + h)
        if !clear(rect) { continue }
        let tailX = clamp(r.anchorX - left - tailHalf, tailInset - tailHalf, w - tailInset - tailHalf)
        let reaches = abs(left + tailX + tailHalf - r.anchorX) < 2
        return (rect, tailX, reaches && lift == 0)
      }
    }
    return nil
  }

  static func findMini(_ r: BubbleRequest, _ size: SceneSize, _ clear: (R) -> Bool, wide: Bool = false) -> R? {
    var spots: [(Double, Double)] = [(0.36, 0), (-0.36, 0)]
    if wide {
      for dy in [0, -0.5, 0.5, -1.0] { for dx in [0, 0.7, -0.7, 1.1, -1.1] { spots.append((dx, dy)) } }
    }
    for (dx, dy) in spots {
      let cx = r.anchorX + dx * r.drawn
      let left = clamp(cx - mini / 2, edge, size.w - mini - edge)
      let top = clamp(r.headY - mini * 0.6 + dy * r.drawn, edge, size.h - mini - edge)
      let rect = R(left: left, top: top, right: left + mini, bottom: top + mini)
      if clear(rect) { return rect }
    }
    return nil
  }
}
