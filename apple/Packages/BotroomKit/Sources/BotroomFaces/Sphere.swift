import Foundation

public struct Orientation: Hashable, Sendable {
  public var yaw: Double, pitch: Double, roll: Double
  public init(yaw: Double, pitch: Double, roll: Double = 0) { (self.yaw, self.pitch, self.roll) = (yaw, pitch, roll) }
}

public enum Sphere {
  public static let radius = Eyes.faceBox / 2
  static let camera = 3.5
  public static let restGaze = Orientation(yaw: 22, pitch: 10, roll: -8)
  public static let gazeYawRange: ClosedRange<Double> = -10...42
  public static let gazePitchRange: ClosedRange<Double> = -4...24

  static let deg = Double.pi / 180

  public static func projectPoint(_ x: Double, _ y: Double, _ o: Orientation) -> (x: Double, y: Double, z: Double) {
    let r = radius
    let lon = (x - Eyes.faceCentre.x) / r
    let lat = (y - Eyes.faceCentre.y) / r
    let x0 = r * cos(lat) * sin(lon)
    let y0 = r * sin(lat)
    let z0 = r * cos(lat) * cos(lon)
    let yaw = o.yaw * deg
    let pitch = o.pitch * deg
    let x1 = x0 * cos(yaw) + z0 * sin(yaw)
    let z1 = -x0 * sin(yaw) + z0 * cos(yaw)
    let y2 = y0 * cos(pitch) - z1 * sin(pitch)
    let z2 = y0 * sin(pitch) + z1 * cos(pitch)
    let depth = camera * r
    let k = (depth - r) / (depth - z2)
    let roll = o.roll * deg
    let sx = x1 * k
    let sy = y2 * k
    return (Eyes.faceCentre.x + sx * cos(roll) - sy * sin(roll), Eyes.faceCentre.y + sx * sin(roll) + sy * cos(roll), z2)
  }

  public static func projectRing(_ ring: Ring, _ o: Orientation, sx: Double = 1, sy: Double = 1) -> (ring: Ring, z: Double) {
    var cx = 0.0
    var cy = 0.0
    for p in ring {
      cx += p.x
      cy += p.y
    }
    cx /= Double(ring.count)
    cy /= Double(ring.count)
    let out = ring.map { p in
      let q = projectPoint(cx + (p.x - cx) * sx, cy + (p.y - cy) * sy, o)
      return FacePoint(q.x, q.y)
    }
    return (out, projectPoint(cx, cy, o).z)
  }
}
