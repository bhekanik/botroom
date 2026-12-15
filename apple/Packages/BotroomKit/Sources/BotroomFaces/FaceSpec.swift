import Foundation

public enum BodyID: String, Codable, CaseIterable, Sendable {
  case blob, pebble, squircle, capsule, drop, shield, hexagon, diamond, star, cloud, heart, clover
}

public enum ColorID: String, Codable, CaseIterable, Sendable {
  case ivory, graphite, red, tangerine, amber, green, teal, sky, indigo, violet, magenta
}

public enum EyeStyle: String, Codable, CaseIterable, Sendable {
  case pill, round, slit
}

public struct FaceSpec: Codable, Hashable, Sendable {
  public static let eyeScaleRange: ClosedRange<Double> = 0.8...1.25

  public var v: Int
  public var body: BodyID
  public var color: ColorID
  public var eyes: EyeStyle
  public var eyeScale: Double

  public init(body: BodyID, color: ColorID, eyes: EyeStyle = .pill, eyeScale: Double = 1) {
    self.v = 1
    self.body = body
    self.color = color
    self.eyes = eyes
    self.eyeScale = eyeScale
  }

  private enum CodingKeys: String, CodingKey { case v, body, color, eyes, eyeScale }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    v = try c.decode(Int.self, forKey: .v)
    guard v == 1 else {
      throw DecodingError.dataCorruptedError(forKey: .v, in: c, debugDescription: "face spec version \(v) is not 1")
    }
    body = try c.decode(BodyID.self, forKey: .body)
    color = try c.decode(ColorID.self, forKey: .color)
    eyes = try c.decode(EyeStyle.self, forKey: .eyes)
    eyeScale = try c.decodeIfPresent(Double.self, forKey: .eyeScale) ?? 1
    guard Self.eyeScaleRange.contains(eyeScale) else {
      throw DecodingError.dataCorruptedError(forKey: .eyeScale, in: c, debugDescription: "eyeScale \(eyeScale) is outside 0.8…1.25")
    }
  }
}

public enum FaceSeed {
  public static func fnv1a(_ input: String) -> UInt32 {
    var hash: UInt32 = 0x811c9dc5
    for unit in input.utf16 {
      hash ^= UInt32(unit)
      hash = hash &* 0x01000193
    }
    return hash
  }

  public static func face(for botId: String) -> FaceSpec {
    let h = fnv1a(botId)
    let bodies = BodyID.allCases
    let colors = ColorID.allCases
    return FaceSpec(body: bodies[Int(h % UInt32(bodies.count))], color: colors[Int((h >> 8) % UInt32(colors.count))])
  }

  public static func faces(for botIds: [String]) -> [(id: String, face: FaceSpec)] {
    let colors = ColorID.allCases
    var out: [(id: String, face: FaceSpec)] = []
    var previous: ColorID?
    for id in botIds {
      var face = face(for: id)
      if face.color == previous, let index = colors.firstIndex(of: face.color) {
        face.color = colors[(index + 1) % colors.count]
      }
      out.append((id, face))
      previous = face.color
    }
    return out
  }
}
