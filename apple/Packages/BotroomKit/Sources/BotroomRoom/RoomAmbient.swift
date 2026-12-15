import SwiftUI

struct RoomAmbient {
  enum Motion: Sendable {
    case bubble(Double)
    case steam(Double)
    case sway(CGPoint)
    case orbit
  }

  static let tvParts: Set<String> = ["tv-glow", "tv-screen", "tv-orbit", "tv-planet", "tv-ridge", "tv-landscape"]
  private static let tvStops = [(0.0, 1.0, 0.75), (0.31, 1.12, 1.0), (0.58, 0.92, 0.6), (0.83, 1.05, 0.9), (1.0, 1.0, 0.75)]

  let seconds: Double
  let brightness: Double
  let glow: Double

  init(at seconds: Double) {
    self.seconds = seconds
    let phase = seconds.truncatingRemainder(dividingBy: 7) / 7
    let stops = Self.tvStops
    let index = stops.dropLast().lastIndex(where: { $0.0 <= phase }) ?? 0
    let (start, brightness, from) = stops[index]
    let (end, _, to) = stops[index + 1]
    let progress = (phase - start) / (end - start)
    self.brightness = brightness
    glow = from + (to - from) * (0.5 - cos(.pi * progress) / 2)
  }

  func draw(_ original: RoomShape, in context: inout GraphicsContext) {
    var shape = original
    if shape.name == "tv-glow" { shape.opacity = glow }
    else if Self.tvParts.contains(shape.name) { context.addFilter(.brightness(brightness - 1)) }

    switch shape.ambient {
    case .bubble(let delay):
      let progress = phase(3.8, delay)
      let scale = 0.6 + 0.5 * progress
      shape.opacity = opacity(progress, peakAt: 0.2, peak: 0.8)
      shape.rect = shape.rect.insetBy(dx: shape.rect.width * (1 - scale) / 2, dy: shape.rect.height * (1 - scale) / 2)
        .offsetBy(dx: 0, dy: -34 * progress * progress)
    case .steam(let delay):
      let progress = phase(4.6, delay)
      let eased = 1 - (1 - progress) * (1 - progress)
      shape.opacity = opacity(progress, peakAt: 0.25, peak: 0.65)
      shape.rect = shape.rect.insetBy(dx: shape.rect.width * (0.3 - 0.8 * eased) / 2, dy: 0)
        .offsetBy(dx: 5 * eased, dy: 3 - 15 * eased)
    case .sway(let pivot):
      context.translateBy(x: pivot.x, y: pivot.y)
      context.rotate(by: .degrees(-2 * cos(phase(9) * 2 * .pi)))
      context.translateBy(x: -pivot.x, y: -pivot.y)
    case .orbit:
      shape.rect = shape.rect.offsetBy(dx: shape.rect.width * (-0.25 + 2.25 * phase(16)), dy: 0)
    case nil:
      break
    }
    shape.draw(in: &context)
  }

  private func phase(_ duration: Double, _ delay: Double = 0) -> Double {
    (seconds + delay).truncatingRemainder(dividingBy: duration) / duration
  }

  private func opacity(_ progress: Double, peakAt: Double, peak: Double) -> Double {
    if progress < peakAt { return peak * progress / peakAt }
    return peak * (1 - progress) / (1 - peakAt)
  }
}
