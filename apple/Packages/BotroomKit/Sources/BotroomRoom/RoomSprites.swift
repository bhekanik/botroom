import BotroomFaces
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

public struct RoomChrome: Sendable {
  public var foreground: Color
  public var muted: Color
  public var info: Color
  public var fontName: String

  public init(foreground: Color, muted: Color, info: Color, fontName: String = "Geist") {
    (self.foreground, self.muted, self.info, self.fontName) = (foreground, muted, info, fontName)
  }

  public static let standard = RoomChrome(foreground: Color(red: 0.118, green: 0.102, blue: 0.082), muted: Color(red: 0.376, green: 0.353, blue: 0.325),
                                          info: Color(red: 0, green: 0.396, blue: 0.706))
}

struct RoomGazeTable {
  static func gaze(_ look: RoomGaze) -> CGPoint {
    switch look {
    case .travel: CGPoint(x: 0.9, y: 0.05)
    case .side: CGPoint(x: 0.6, y: 0)
    case .viewer: CGPoint(x: -1, y: -0.1)
    case .work: CGPoint(x: -0.55, y: 0.9)
    case .up: CGPoint(x: 0.55, y: -0.9)
    case .down: CGPoint(x: 0.35, y: 0.85)
    }
  }
}

struct RoomBotSprite: View {
  let sprite: RoomSprite
  let base: Double
  let light: RoomLight
  let still: Bool
  let open: (String) -> Void
  @State private var hovering = false
  @ReducedMotion private var reduceMotion

  var body: some View {
    Button { open(sprite.bot.id) } label: {
      ZStack(alignment: .bottom) {
        Ellipse()
          .fill(light.shadow.color)
          .frame(width: base * 0.6, height: base * 0.11)
          .scaleEffect(1 - sprite.hop / max(base * 0.55, 1) * 0.6)
          .opacity((0.4 + 0.6 * (1 - sprite.hop / max(base * 0.55, 1) * 0.6)) * (sprite.dim ? 0.4 : 1))
          .padding(.bottom, base * 0.03)
        BotFace(spec: sprite.bot.face, size: base, activity: sprite.bot.state, seed: sprite.bot.id, forceStill: still,
                gaze: RoomGazeTable.gaze(sprite.look))
          .scaleEffect(x: sprite.flip ? -1 : 1, y: 1)
          .animation(reduceMotion || still ? nil : .easeOut(duration: 0.16), value: sprite.flip)
          .scaleEffect(x: sprite.sx, y: sprite.sy, anchor: UnitPoint(x: 0.5, y: 0.94))
          .offset(y: -sprite.hop / sprite.scale)
          .opacity(sprite.dim ? 0.42 : 1)
        prop
      }
      .frame(width: base, height: base)
      #if os(iOS)
      .frame(minWidth: max(base, 44 / max(sprite.scale, 0.5)), minHeight: max(base, 44 / max(sprite.scale, 0.5)))
      #endif
      .overlay(alignment: .bottom) {
        if hovering {
          Text(sprite.bot.name)
            .font(.system(size: 12 / sprite.scale, weight: .medium))
            .padding(.horizontal, 8 / sprite.scale)
            .padding(.vertical, 2 / sprite.scale)
            .background(Capsule().fill(RoomBubbleColours(dark: light.dark).bubble))
            .fixedSize()
            .offset(y: (16 + 6) / sprite.scale)
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .accessibilityLabel(Text(sprite.bot.accessibilityLabel))
    .accessibilityIdentifier("room.bot.\(sprite.bot.id)")
    .scaleEffect(sprite.scale, anchor: .bottom)
    .offset(x: sprite.px - base / 2, y: sprite.feet - base)
  }

  @ViewBuilder private var prop: some View {
    switch sprite.prop {
    case .read:
      HStack(spacing: 0) {
        light.page.color
        light.spine.color.frame(width: base * 0.52 * 0.06)
        light.page.color
      }
      .frame(width: base * 0.52, height: base * 0.24)
      .clipShape(UnevenRoundedRectangle(cornerRadii: RectangleCornerRadii(topLeading: 4, bottomLeading: 6, bottomTrailing: 6, topTrailing: 4)))
      .overlay(UnevenRoundedRectangle(cornerRadii: RectangleCornerRadii(topLeading: 4, bottomLeading: 6, bottomTrailing: 6, topTrailing: 4)).stroke(light.cover.color, lineWidth: 1.5))
      .padding(.bottom, base * 0.06)
    case .tea:
      UnevenRoundedRectangle(cornerRadii: RectangleCornerRadii(topLeading: 3, bottomLeading: 7, bottomTrailing: 7, topTrailing: 3))
        .fill(light.mug.color)
        .frame(width: base * 0.17, height: base * 0.18)
        .overlay(alignment: sprite.flip ? .leading : .trailing) {
          Circle().stroke(light.mug.color, lineWidth: 2)
            .frame(width: base * 0.17 * 0.45, height: base * 0.18 * 0.45)
            .offset(x: (sprite.flip ? -1 : 1) * base * 0.17 * 0.38, y: -base * 0.18 * 0.05)
        }
        .frame(maxWidth: .infinity, alignment: sprite.flip ? .leading : .trailing)
        .padding(.horizontal, base * 0.06)
        .padding(.bottom, base * 0.14)
    case .chat:
      HStack(spacing: 3) { ForEach(0..<3, id: \.self) { _ in Circle().frame(width: 4, height: 4) } }
        .foregroundStyle(RoomChrome.standard.muted.opacity(0.45))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: sprite.flip ? .topLeading : .topTrailing)
        .offset(x: (sprite.flip ? -1 : 1) * base * 0.06, y: -base * 0.04)
    default:
      EmptyView()
    }
  }
}

struct RoomLaptop: View {
  let box: SceneBox
  let light: RoomLight

  var body: some View {
    ZStack(alignment: .bottom) {
      UnevenRoundedRectangle(cornerRadii: RectangleCornerRadii(topLeading: 7, bottomLeading: 4, bottomTrailing: 4, topTrailing: 7))
        .fill(light.laptop.color)
        .shadow(color: light.screenGlow.color, radius: 8, y: -4)
        .padding(.bottom, box.height * 0.18)
      Capsule().fill(light.laptopBase.color)
        .frame(width: box.width * 1.16, height: box.height * 0.22)
    }
    .frame(width: box.width, height: box.height)
    .offset(x: box.left, y: box.top)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

struct RoomBubbleColours {
  let dark: Bool
  var bubble: Color { dark ? Color(red: 0.149, green: 0.149, blue: 0.173) : .white }
  var muted: Color { dark ? Color(red: 0.122, green: 0.122, blue: 0.141) : Color(red: 0.957, green: 0.957, blue: 0.949) }
  var ring: Color { dark ? .white.opacity(0.07) : Color(red: 0.078, green: 0.078, blue: 0.094).opacity(0.07) }
}

public struct RoomBubbleMetrics: Sendable {
  public var compact: Bool
  public var fontSize: Double
  public var fontName: String

  var lineHeight: Double { compact ? fontSize * 16 / 12 : fontSize * 18 / 13 }
  var padX: Double { compact ? 9 : 11 }
  var padY: Double { compact ? 4 : 6 }
  var dot: Double { compact ? 6 : 7 }
  var gap: Double { compact ? 6 : 7 }
  var radius: Double { compact ? 12 : 14 }
  var dotsSize: Double { compact ? 5 : 6 }
  var dotsGap: Double { compact ? 3 : 4 }
  var dotsPad: Double { compact ? 2 : 3 }

  public func size(_ kind: BubbleKind, _ text: String) -> CGSize {
    switch kind {
    case .speech, .muted:
      let textWidth = Self.width(text, name: fontName, size: fontSize) * 1.03
      let width = padX * 2 + (kind == .speech ? dot + gap : 0) + textWidth
      return CGSize(width: ceil(width), height: max(compact ? 26 : 0, lineHeight + padY * 2))
    case .thought, .chat:
      let dots = dotsSize * 3 + dotsGap * 2
      return CGSize(width: dots + (kind == .thought && !compact ? 10 : padX) * 2, height: max(compact ? 26 : 0, dotsSize + dotsPad * 2 + padY * 2))
    case .wait:
      let pad = compact ? 4.0 : 5
      return CGSize(width: 14 + pad * 2, height: max(compact ? 26 : 0, 16 + pad * 2))
    case .sleep:
      return CGSize(width: 34, height: 34)
    }
  }

  static func width(_ text: String, name: String, size: Double) -> Double {
    let key = "\(name)|\(size)|\(text)"
    if let known = widths.value(key) { return known }
    let width = measure(text, name: name, size: size)
    widths.store(key, width)
    return width
  }

  static let widths = WidthCache()

  static func measure(_ text: String, name: String, size: Double) -> Double {
    #if os(iOS)
    let font = UIFont(name: name, size: size) ?? UIFont.systemFont(ofSize: size, weight: .medium)
    #else
    let font = NSFont(name: name, size: size) ?? NSFont.systemFont(ofSize: size, weight: .medium)
    #endif
    return (text as NSString).size(withAttributes: [.font: font]).width
  }
}

struct RoomBubbleView: View {
  let bubble: RoomBubble
  let metrics: RoomBubbleMetrics
  let chrome: RoomChrome
  let dark: Bool
  let still: Bool
  let open: (String) -> Void

  var body: some View {
    let colours = RoomBubbleColours(dark: dark)
    let placed = bubble.placed
    let size = metrics.size(bubble.kind, bubble.text)
    Group {
      if placed.mode == .mini {
        Circle().fill(colours.bubble)
          .overlay(Circle().stroke(colours.ring, lineWidth: 1))
          .overlay {
            Circle().fill(bubble.kind == .speech ? chrome.info : chrome.muted).frame(width: bubble.kind == .speech ? metrics.dot : 6, height: bubble.kind == .speech ? metrics.dot : 6)
          }
          .frame(width: BubbleLayout.mini, height: BubbleLayout.mini)
          .shadow(color: .black.opacity(0.12), radius: 5, y: 3)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      } else if bubble.kind == .speech || bubble.kind == .muted {
        Button { open(bubble.bot.id) } label: { box(size, colours) }
          .buttonStyle(.plain)
          .accessibilityLabel(Text("\(bubble.bot.name): \(bubble.text). Open"))
          .accessibilityIdentifier("room.bubble.\(bubble.bot.id)")
      } else {
        box(size, colours).allowsHitTesting(false).accessibilityHidden(true)
      }
    }
    .offset(x: placed.left, y: placed.top)
  }

  @ViewBuilder private func box(_ size: CGSize, _ colours: RoomBubbleColours) -> some View {
    let kind = bubble.kind
    let fill = kind == .muted ? colours.muted : colours.bubble
    ZStack(alignment: .topLeading) {
      switch kind {
      case .speech, .muted:
        HStack(spacing: metrics.gap) {
          if kind == .speech { Circle().fill(chrome.info).frame(width: metrics.dot, height: metrics.dot) }
          Text(bubble.text).font(.custom(metrics.fontName, fixedSize: metrics.fontSize).weight(.medium)).lineLimit(1).fixedSize()
            .foregroundStyle(kind == .muted ? chrome.muted : chrome.foreground)
        }
        .frame(width: size.width, height: size.height)
        .background(RoundedRectangle(cornerRadius: metrics.radius).fill(fill).shadow(color: .black.opacity(0.18), radius: 8, y: 6))
        .overlay(RoundedRectangle(cornerRadius: metrics.radius).stroke(colours.ring, lineWidth: 1))
      case .thought, .chat:
        RoomDots(size: metrics.dotsSize, gap: metrics.dotsGap, colour: chrome.muted, period: kind == .chat ? 0.9 : 1.4, still: still)
          .frame(width: size.width, height: size.height)
          .background(RoundedRectangle(cornerRadius: kind == .thought ? size.height / 2 : metrics.radius).fill(fill).shadow(color: .black.opacity(0.18), radius: 8, y: 6))
          .overlay(RoundedRectangle(cornerRadius: kind == .thought ? size.height / 2 : metrics.radius).stroke(colours.ring, lineWidth: 1))
      case .wait:
        Hourglass().stroke(chrome.muted, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
          .frame(width: 14, height: 16)
          .frame(width: size.width, height: size.height)
          .background(Capsule().fill(fill).shadow(color: .black.opacity(0.18), radius: 8, y: 6))
          .overlay(Capsule().stroke(colours.ring, lineWidth: 1))
      case .sleep:
        RoomSleep(colour: chrome.muted, still: still).frame(width: 34, height: 34)
      }
      if bubble.placed.tailVisible && (kind == .speech || kind == .muted || kind == .chat) {
        BubbleTail().fill(fill).frame(width: 20, height: 11).offset(x: bubble.placed.tailX, y: size.height - 1)
      }
      if kind == .thought && bubble.placed.tailVisible {
        Circle().fill(fill).overlay(Circle().stroke(colours.ring, lineWidth: 1)).frame(width: 8, height: 8).offset(x: bubble.placed.tailX + 8, y: size.height + 2)
        Circle().fill(fill).overlay(Circle().stroke(colours.ring, lineWidth: 1)).frame(width: 5, height: 5).offset(x: bubble.placed.tailX + 4, y: size.height + 11)
      }
    }
  }
}

struct BubbleTail: Shape {
  func path(in rect: CGRect) -> Path {
    let sx = rect.width / 20, sy = rect.height / 11
    var p = Path()
    p.move(to: CGPoint(x: 0, y: 0))
    p.addCurve(to: CGPoint(x: 9.1 * sx, y: 7.4 * sy), control1: CGPoint(x: 6 * sx, y: 0), control2: CGPoint(x: 8.2 * sx, y: 3.2 * sy))
    p.addQuadCurve(to: CGPoint(x: 10.9 * sx, y: 7.4 * sy), control: CGPoint(x: 10 * sx, y: 10.6 * sy))
    p.addCurve(to: CGPoint(x: 20 * sx, y: 0), control1: CGPoint(x: 11.8 * sx, y: 3.2 * sy), control2: CGPoint(x: 14 * sx, y: 0))
    p.closeSubpath()
    return p.offsetBy(dx: rect.minX, dy: rect.minY)
  }
}

struct Hourglass: Shape {
  func path(in rect: CGRect) -> Path {
    let sx = rect.width / 14, sy = rect.height / 16
    func pt(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy) }
    var p = Path()
    p.move(to: pt(3, 1.5))
    p.addLine(to: pt(11, 1.5))
    p.addQuadCurve(to: pt(12, 2.5), control: pt(12, 1.5))
    p.addCurve(to: pt(8.6, 8), control1: pt(12, 4.9), control2: pt(10.4, 6.4))
    p.addCurve(to: pt(12, 13.5), control1: pt(10.4, 9.6), control2: pt(12, 11.1))
    p.addQuadCurve(to: pt(11, 14.5), control: pt(12, 14.5))
    p.addLine(to: pt(3, 14.5))
    p.addQuadCurve(to: pt(2, 13.5), control: pt(2, 14.5))
    p.addCurve(to: pt(5.4, 8), control1: pt(2, 11.1), control2: pt(3.6, 9.6))
    p.addCurve(to: pt(2, 2.5), control1: pt(3.6, 6.4), control2: pt(2, 4.9))
    p.addQuadCurve(to: pt(3, 1.5), control: pt(2, 1.5))
    p.closeSubpath()
    p.move(to: pt(4.6, 12.6))
    p.addCurve(to: pt(7, 10), control1: pt(5.2, 11.4), control2: pt(6, 10.7))
    p.addCurve(to: pt(9.4, 12.6), control1: pt(8, 10.7), control2: pt(8.8, 11.4))
    p.closeSubpath()
    return p
  }
}

struct RoomDots: View {
  let size: Double
  let gap: Double
  let colour: Color
  let period: Double
  let still: Bool

  var body: some View {
    TimelineView(.animation(minimumInterval: 1.0 / 20, paused: still)) { timeline in
      let t = still ? 0 : timeline.date.timeIntervalSinceReferenceDate
      HStack(spacing: gap) {
        ForEach(0..<3, id: \.self) { i in
          let phase = ((t - Double(i) * period * 0.13) / period).truncatingRemainder(dividingBy: 1)
          let up = phase < 0.6 ? sin(phase / 0.6 * .pi) : 0
          Circle().fill(colour).frame(width: size, height: size)
            .opacity(still ? 0.5 : 0.35 + 0.55 * up)
            .offset(y: -1.5 * up)
        }
      }
    }
  }
}

struct RoomSleep: View {
  let colour: Color
  let still: Bool

  var body: some View {
    TimelineView(.animation(minimumInterval: 1.0 / 20, paused: still)) { timeline in
      let t = timeline.date.timeIntervalSinceReferenceDate
      ZStack(alignment: .topLeading) {
        ForEach(0..<3, id: \.self) { i in
          let phase = ((t + Double(3 - i) * 1.2) / 3.6).truncatingRemainder(dividingBy: 1)
          let fade = still ? 0.7 : (phase < 0.25 ? phase / 0.25 * 0.85 : phase < 0.7 ? 0.85 - (phase - 0.25) / 0.45 * 0.25 : 0.6 * (1 - (phase - 0.7) / 0.3))
          Text("z").font(.system(size: [10.0, 13, 16][i], weight: .semibold)).foregroundStyle(colour)
            .opacity(fade)
            .offset(x: [2.0, 11, 21][i] + (still ? 0 : 5 * phase), y: [20.0, 10, 0][i] + (still ? 0 : 4 - 12 * phase))
        }
      }
      .frame(width: 34, height: 34, alignment: .topLeading)
    }
  }
}

final class WidthCache: @unchecked Sendable {
  private let lock = NSLock()
  private var table: [String: Double] = [:]

  func value(_ key: String) -> Double? { lock.withLock { table[key] } }

  func store(_ key: String, _ width: Double) {
    lock.withLock {
      if table.count > 256 { table.removeAll() }
      table[key] = width
    }
  }
}
