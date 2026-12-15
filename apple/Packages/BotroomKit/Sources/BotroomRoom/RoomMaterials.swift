import Foundation
import SwiftUI

public struct RGBA: Equatable, Sendable {
  public var r: Double, g: Double, b: Double, a: Double

  public init(_ hex: UInt32, _ alpha: Double = 1) {
    r = Double((hex >> 16) & 0xFF) / 255
    g = Double((hex >> 8) & 0xFF) / 255
    b = Double(hex & 0xFF) / 255
    a = alpha
  }

  public init(r: Double, g: Double, b: Double, a: Double = 1) { (self.r, self.g, self.b, self.a) = (r, g, b, a) }

  public static func rgb(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1) -> RGBA { RGBA(r: r / 255, g: g / 255, b: b / 255, a: a) }

  public var color: Color { Color(.sRGB, red: r, green: g, blue: b, opacity: a) }

  public func opacity(_ k: Double) -> RGBA { RGBA(r: r, g: g, b: b, a: a * k) }

  public static func mix(_ day: RGBA, _ night: RGBA, _ k: Double) -> RGBA {
    let k = max(0, min(1, k))
    if k >= 1 { return day }
    if k <= 0 { return night }
    let a = day.a * k + night.a * (1 - k)
    let p = day.oklab, q = night.oklab
    let lab = (p.0 * day.a * k + q.0 * night.a * (1 - k), p.1 * day.a * k + q.1 * night.a * (1 - k), p.2 * day.a * k + q.2 * night.a * (1 - k))
    guard a > 0 else { return RGBA(r: 0, g: 0, b: 0, a: 0) }
    var out = RGBA.fromOklab(lab.0 / a, lab.1 / a, lab.2 / a)
    out.a = a
    return out
  }

  var oklab: (Double, Double, Double) {
    func linear(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
    let lr = linear(r), lg = linear(g), lb = linear(b)
    let l = cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
    let m = cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
    let s = cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
    return (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
  }

  static func fromOklab(_ L: Double, _ A: Double, _ B: Double) -> RGBA {
    let l = pow(L + 0.3963377774 * A + 0.2158037573 * B, 3)
    let m = pow(L - 0.1055613458 * A - 0.0638541728 * B, 3)
    let s = pow(L - 0.0894841775 * A - 1.2914855480 * B, 3)
    func gamma(_ c: Double) -> Double {
      let v = c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055
      return max(0, min(1, v))
    }
    return RGBA(r: gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
                g: gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
                b: gamma(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s))
  }
}

public struct RoomLight: Equatable, Sendable {
  public var look: RoomLook
  public var sky: Sky
  public var dark: Bool
  public var lightsOn: Bool

  public init(look: RoomLook, sky: Sky, dark: Bool, lightsOn: Bool) {
    (self.look, self.sky, self.dark, self.lightsOn) = (look, sky, dark, lightsOn)
  }

  public var k: Double { dark ? sky.light * 0.06 : max(sky.light, lightsOn ? 0.1 : 0) }

  public func mix(_ day: UInt32, _ night: UInt32) -> RGBA { RGBA.mix(RGBA(day), RGBA(night), k) }
  func mix(_ pair: (UInt32, UInt32)) -> RGBA { mix(pair.0, pair.1) }

  var materials: RoomMaterialTable { .graphite }

  var wall: RGBA { mix(materials.wall) }
  var floorA: RGBA { mix(materials.floorA) }
  var floorB: RGBA { mix(materials.floorB) }
  var frame: RGBA { mix(materials.frame) }
  var sill: RGBA { mix(materials.sill) }
  var knob: RGBA { mix(0x4A4A4A, 0x3D3D3D) }
  var metal: RGBA { mix(0x4A4A4A, 0x3D3D3D) }
  var shade: RGBA { lightsOn ? RGBA(0xF0F0F0) : mix(0xF5F5F5, 0x3D3D3D) }
  var basketA: RGBA { mix(0xCFCFCF, 0x222222) }
  var basketB: RGBA { mix(0xCFCFCF, 0x222222) }
  var cup: RGBA { mix(0xF5F5F5, 0x959595) }
  var tv: RGBA { mix(0x3B3B3B, 0x0E0E0E) }
  var decorA: RGBA { mix(materials.decorA) }
  var decorB: RGBA { mix(materials.decorB) }
  var decorC: RGBA { mix(materials.decorC) }
  var floorLines: RGBA { materials.floorLines }
  var wood: RGBA { mix(0x6A6A6A, 0x2C2C2C) }
  var woodTop: RGBA { mix(0xD8D8D8, 0x3A3A3A) }
  var cloth: RGBA { mix(0x9A9A9A, 0x333333) }
  var clothLight: RGBA { mix(0xB5B5B5, 0x3F3F3F) }
  var ceramic: RGBA { mix(0xF5F5F5, 0x959595) }
  var leaf: RGBA { mix(0x6D8A76, 0x3C5444) }
  var lMetal: RGBA { mix(0x4A4A4A, 0x3D3D3D) }
  var door: RGBA { mix(0xD2D2D2, 0x202020) }
  var doorRing: RGBA { mix(materials.frame) }
  var skirting: RGBA { mix(materials.frame) }
  var rug: RGBA { mix(0xCFCFCF, 0x222222) }
  var books: [RGBA] { [mix(0x5A5A5A, 0x3A3A3A), mix(0x8C8C8C, 0x333333), mix(0xC4C4C4, 0x3D3D3D)] }
  var laptop: RGBA { mix(0xC9C9C9, 0x3B3B3B) }
  var laptopBase: RGBA { mix(0xB9B9B9, 0x2F2F2F) }
  var screenGlow: RGBA { RGBA.mix(RGBA(0xFFFFFF, 0), RGBA.rgb(160, 180, 255, 0.22), k) }
  var shadow: RGBA { RGBA.mix(RGBA.rgb(20, 20, 20, 0.13), RGBA.rgb(0, 0, 0, 0.45), k) }
  var page: RGBA { mix(0xFAFAFA, 0xD7D7D7) }
  var spine: RGBA { mix(0xD5D5D5, 0x9A9A9A) }
  var cover: RGBA { mix(0xC6C6C6, 0x555555) }
  var mug: RGBA { mix(0xD0D0D0, 0x6A6A6A) }

  var hedge: RGBA { RGBA.mix(RGBA(dark ? 0x5D7B62 : 0xC2CABF), RGBA(0x15181C), sky.light) }

  var skyStops: (RGBA, RGBA) {
    switch (sky.phase, dark) {
    case (.day, false): (RGBA(0xD9E1EB), RGBA(0xEDF0F3))
    case (.day, true): (RGBA(0x6FA6DC), RGBA(0xBCD8F0))
    case (.dawn, false): (RGBA(0xB9BFD6), RGBA(0xE9D8CF))
    case (.dawn, true): (RGBA(0x8F9CC8), RGBA(0xF0C9B4))
    case (.golden, false): (RGBA(0xD8D3C8), RGBA(0xF0DCC0))
    case (.golden, true): (RGBA(0xA7B4C9), RGBA(0xF6CF9A))
    case (.dusk, _): (RGBA(0x2F3352), RGBA(0x6B5D72))
    case (.night, _): (RGBA(0x1A1E30), RGBA(0x2A2D42))
    }
  }

  var sun: (fill: RGBA, glow: RGBA, radius: Double) {
    switch sky.phase {
    case .dawn, .golden: (RGBA(0xFBEED6), RGBA.rgb(255, 228, 190, 0.7), 26)
    case .dusk: (RGBA(0xF3D9C0), RGBA.rgb(243, 217, 192, 0.35), 20)
    default: (RGBA(0xFFFFFF), RGBA.rgb(255, 255, 255, 0.8), 24)
    }
  }

  var cloud: RGBA {
    switch sky.phase {
    case .dawn: RGBA.rgb(255, 226, 214, 0.7)
    case .golden: RGBA.rgb(255, 232, 200, 0.7)
    case .dusk: RGBA.rgb(150, 130, 160, 0.45)
    default: RGBA.rgb(255, 255, 255, 0.75)
    }
  }

  var windowLight: (RGBA, Double) {
    let warm = sky.phase == .dawn || sky.phase == .golden
    if dark { return (RGBA.rgb(240, 240, 240, 0.14), sky.light) }
    return (warm ? RGBA.rgb(255, 232, 200, 0.7) : RGBA.rgb(255, 255, 255, 0.7), sky.light * 0.95)
  }

  var windowWallLight: (RGBA, Double) {
    if sky.phase == .night { return (RGBA(0xFFFFFF, 0), 0) }
    return dark ? (RGBA.rgb(240, 240, 240, 0.06), sky.light * 0.9) : (RGBA.rgb(255, 255, 255, 0.18), sky.light * 0.9)
  }

  public var headerIsDark: Bool { dark || sky.light < 0.45 }
}

struct RoomMaterialTable {
  var wall: (UInt32, UInt32)
  var floorA: (UInt32, UInt32)
  var floorB: (UInt32, UInt32)
  var frame: (UInt32, UInt32)
  var sill: (UInt32, UInt32)
  var decorA: (UInt32, UInt32)
  var decorB: (UInt32, UInt32)
  var decorC: (UInt32, UInt32)
  var floorLines: RGBA

  static let graphite = RoomMaterialTable(
    wall: (0xF1F1F1, 0x191919), floorA: (0xE2E2E2, 0x141414), floorB: (0xEAEAEA, 0x1B1B1B), frame: (0xDDDDDD, 0x282828),
    sill: (0xDDDDDD, 0x282828), decorA: (0x5A5A5A, 0x2C2C2C), decorB: (0x8C8C8C, 0x3D3D3D), decorC: (0xC4C4C4, 0x1B1B1B),
    floorLines: RGBA.rgb(110, 110, 110, 0.04))
}
