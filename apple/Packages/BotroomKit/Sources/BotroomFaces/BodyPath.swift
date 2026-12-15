public struct Cubics: Sendable {
  public struct Segment: Sendable {
    public var c1: FacePoint, c2: FacePoint, end: FacePoint
  }
  public var start: FacePoint
  public var segments: [Segment]
}

public enum BodyPath {
  public static func ringAtYaw(_ yaws: [Double], _ rings: [[Double]], _ yaw: Double) -> [Double] {
    let last = yaws.count - 1
    if yaw <= yaws[0] { return rings[0] }
    if yaw >= yaws[last] { return rings[last] }
    var i = 0
    while yaw > yaws[i + 1] { i += 1 }
    let t = (yaw - yaws[i]) / (yaws[i + 1] - yaws[i])
    let a = rings[i]
    let b = rings[i + 1]
    return a.indices.map { k in a[k] + (b[k] - a[k]) * t }
  }

  public static func ringCubics(_ flat: [Double]) -> Cubics {
    let n = flat.count / 2
    func x(_ i: Int) -> Double { flat[2 * (((i % n) + n) % n)] }
    func y(_ i: Int) -> Double { flat[2 * (((i % n) + n) % n) + 1] }
    func mx(_ i: Int) -> Double { (x(i) + x(i + 1)) / 2 }
    func my(_ i: Int) -> Double { (y(i) + y(i + 1)) / 2 }
    var cx = mx(0)
    var cy = my(0)
    var out = Cubics(start: FacePoint(cx, cy), segments: [])
    out.segments.reserveCapacity(n)
    for i in 1...n {
      let px = x(i)
      let py = y(i)
      let nx = mx(i)
      let ny = my(i)
      out.segments.append(.init(
        c1: FacePoint(cx + (2.0 / 3.0) * (px - cx), cy + (2.0 / 3.0) * (py - cy)),
        c2: FacePoint(nx + (2.0 / 3.0) * (px - nx), ny + (2.0 / 3.0) * (py - ny)),
        end: FacePoint(nx, ny)))
      cx = nx
      cy = ny
    }
    return out
  }
}
