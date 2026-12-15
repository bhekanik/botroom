import SwiftUI

public struct RoomShape: Sendable {
  public enum Corners: Sendable {
    case square
    case radius(Double)
    case ellipse
    case each(Double, Double, Double, Double)
  }

  public enum Fill: Sendable {
    case color(RGBA)
    case vertical([RGBA])
    case horizontal([RGBA])
    case radial([(RGBA, Double)])
  }

  public var name: String
  public var rect: CGRect
  public var z: Int
  public var corners: Corners = .square
  public var fill: Fill
  public var opacity: Double = 1
  public var stroke: (RGBA, Double)? = nil
  public var clip: (CGRect, Corners)? = nil
  public var trapezoid: Double? = nil
  public var rotation: Double = 0
  var ambient: RoomAmbient.Motion? = nil

  public init(_ name: String, _ left: Double, _ top: Double, _ width: Double, _ height: Double, z: Int, corners: Corners = .square, fill: Fill,
              opacity: Double = 1, in parent: RoomShape? = nil) {
    self.name = name
    let origin = parent?.rect.origin ?? .zero
    rect = CGRect(x: origin.x + JS.round(left), y: origin.y + JS.round(top), width: JS.round(width), height: JS.round(height))
    self.z = parent?.z ?? z
    self.corners = corners
    self.fill = fill
    self.opacity = opacity
    if let parent { clip = parent.clip ?? (parent.rect, parent.corners) }
  }

  func clipped(by parent: RoomShape) -> RoomShape {
    var copy = self
    copy.clip = (parent.rect, parent.corners)
    return copy
  }

  var path: Path { Self.path(rect, corners, trapezoid: trapezoid) }

  static func path(_ rect: CGRect, _ corners: Corners, trapezoid: Double? = nil) -> Path {
    if let inset = trapezoid {
      var p = Path()
      p.move(to: CGPoint(x: rect.minX + rect.width * inset, y: rect.minY))
      p.addLine(to: CGPoint(x: rect.maxX - rect.width * inset, y: rect.minY))
      p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
      p.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
      p.closeSubpath()
      return p
    }
    switch corners {
    case .square: return Path(rect)
    case .ellipse: return Path(ellipseIn: rect)
    case .radius(let r):
      let r = min(r, rect.width / 2, rect.height / 2)
      return Path(roundedRect: rect, cornerRadius: max(0, r), style: .circular)
    case .each(let tl, let tr, let br, let bl):
      let limit = min(rect.width / 2, rect.height / 2)
      return Path(roundedRect: rect, cornerRadii: RectangleCornerRadii(topLeading: min(tl, limit), bottomLeading: min(bl, limit),
                                                                     bottomTrailing: min(br, limit), topTrailing: min(tr, limit)))
    }
  }

  func draw(in context: inout GraphicsContext) {
    var layer = context
    if let clip { layer.clip(to: Self.path(clip.0, clip.1)) }
    layer.opacity = opacity
    var shape = path
    if rotation != 0 {
      let centre = CGPoint(x: rect.midX, y: rect.midY)
      shape = shape.applying(CGAffineTransform(translationX: centre.x, y: centre.y).rotated(by: rotation * .pi / 180).translatedBy(x: -centre.x, y: -centre.y))
    }
    switch fill {
    case .color(let c): layer.fill(shape, with: .color(c.color))
    case .vertical(let stops):
      layer.fill(shape, with: .linearGradient(Gradient(colors: stops.map(\.color)), startPoint: CGPoint(x: rect.midX, y: rect.minY), endPoint: CGPoint(x: rect.midX, y: rect.maxY)))
    case .horizontal(let stops):
      layer.fill(shape, with: .linearGradient(Gradient(colors: stops.map(\.color)), startPoint: CGPoint(x: rect.minX, y: rect.midY), endPoint: CGPoint(x: rect.maxX, y: rect.midY)))
    case .radial(let stops):
      let radius = max(rect.width, rect.height) / 2
      let scaleY = rect.height / max(rect.width, 1)
      var radial = layer
      radial.clip(to: shape)
      radial.translateBy(x: rect.midX, y: rect.midY)
      radial.scaleBy(x: rect.width >= rect.height ? 1 : rect.width / max(rect.height, 1), y: rect.width >= rect.height ? scaleY : 1)
      let gradient = Gradient(stops: stops.map { Gradient.Stop(color: $0.0.color, location: $0.1) })
      radial.fill(Path(ellipseIn: CGRect(x: -radius, y: -radius, width: radius * 2, height: radius * 2)),
                  with: .radialGradient(gradient, center: .zero, startRadius: 0, endRadius: radius))
    }
    if let stroke { layer.stroke(shape, with: .color(stroke.0.color), lineWidth: stroke.1) }
  }
}
