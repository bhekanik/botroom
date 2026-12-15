import CoreGraphics
import Foundation
import Synchronization

public struct StillFace: @unchecked Sendable {
  public let silhouette: CGPath
  public let eyes: [CGPath]

  public static func make(_ spec: FaceSpec, size: Double) -> StillFace {
    cache.withLock { cached in
      let key = Key(body: spec.body, eyes: spec.eyes, eyeScale: spec.eyeScale, size: size)
      if let hit = cached[key] { return hit }
      let face = build(spec, size: size)
      if cached.count > 256 { cached.removeAll() }
      cached[key] = face
      return face
    }
  }

  public static func points(_ spec: FaceSpec, size: Double) -> (silhouette: Cubics, eyes: [(ring: Ring, visible: Bool)]) {
    let body = BodyCatalog.shared[spec.body]
    let pose = FaceFrame.restPose(body, eyes: spec.eyes, eyeScale: spec.eyeScale)
    let transforms = FaceFrame.stillTransforms(body, size: size)
    let cubics = BodyPath.ringCubics(pose.silhouette)
    let silhouette = Cubics(
      start: transforms.body.apply(cubics.start),
      segments: cubics.segments.map { .init(c1: transforms.body.apply($0.c1), c2: transforms.body.apply($0.c2), end: transforms.body.apply($0.end)) })
    let eyes = pose.eyes.map { eye in (ring: eye.ring.map(transforms.eyes.apply), visible: eye.visible) }
    return (silhouette, eyes)
  }

  private static func build(_ spec: FaceSpec, size: Double) -> StillFace {
    let (cubics, eyes) = points(spec, size: size)
    let outline = CGMutablePath()
    outline.move(to: CGPoint(cubics.start))
    for s in cubics.segments {
      outline.addCurve(to: CGPoint(s.end), control1: CGPoint(s.c1), control2: CGPoint(s.c2))
    }
    outline.closeSubpath()
    let eyePaths: [CGPath] = eyes.filter(\.visible).map { eye in
      let path = CGMutablePath()
      path.addLines(between: eye.ring.map(CGPoint.init))
      path.closeSubpath()
      return path.copy()!
    }
    return StillFace(silhouette: outline.copy()!, eyes: eyePaths)
  }

  private struct Key: Hashable { let body: BodyID; let eyes: EyeStyle; let eyeScale: Double; let size: Double }
  private static let cache = Mutex<[Key: StillFace]>([:])
}

extension CGPoint {
  init(_ p: FacePoint) { self.init(x: p.x, y: p.y) }
}
