import Foundation

public struct BodyShape: Decodable, Sendable {
  public struct Anchor: Decodable, Sendable { public let x: Double, y: Double, scale: Double }
  public struct Bounds: Decodable, Sendable { public let minX: Double, minY: Double, maxX: Double, maxY: Double }

  public let id: BodyID
  public let name: String
  public let axis: [Double]
  public let anchor: Anchor
  public let head: Bounds
  public let rings: [[Double]]
}

public struct BodyCatalog: Sendable {
  public let yaws: [Double]
  public let ringPoints: Int
  public let bodies: [BodyID: BodyShape]

  public static let shared: BodyCatalog = {
    do {
      return try load(from: Bundle.module.url(forResource: "bodies", withExtension: "json"))
    } catch {
      fatalError("BotroomFaces bodies.json is missing or unreadable: \(error)")
    }
  }()

  public subscript(id: BodyID) -> BodyShape { bodies[id]! }

  static func load(from url: URL?) throws -> BodyCatalog {
    struct File: Decodable { let yaws: [Double]; let ringPoints: Int; let bodies: [BodyShape] }
    guard let url else { throw CocoaError(.fileNoSuchFile) }
    let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
    let bodies = Dictionary(file.bodies.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let complete = Set(bodies.keys) == Set(BodyID.allCases)
      && file.bodies.allSatisfy { $0.rings.count == file.yaws.count && $0.rings.allSatisfy { $0.count == file.ringPoints * 2 } }
    guard complete else {
      throw CocoaError(.coderValueNotFound, userInfo: [NSDebugDescriptionErrorKey: "bodies.json does not hold every body at every yaw"])
    }
    return BodyCatalog(yaws: file.yaws, ringPoints: file.ringPoints, bodies: bodies)
  }
}
