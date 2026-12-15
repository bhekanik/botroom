import SwiftUI

public enum RoomSet {
  static let mullions: [WindowKind: (v: [Double], h: [Double])] = [
    .arch: ([0.5], [0.58]), .tall: ([0.5], [0.4, 0.7]), .wide: ([1.0 / 3, 2.0 / 3], []), .grid: ([1.0 / 3, 2.0 / 3], [1.0 / 3, 2.0 / 3]),
  ]
  static let stars: [(Double, Double, Double)] = [(0.24, 0.22, 0.12), (0.38, 0.5, 0.09), (0.8, 0.6, 0.1)]

  public static func shapes(_ size: SceneSize, _ arrangement: Arrangement, _ light: RoomLight) -> [RoomShape] {
    let w = size.w, h = size.h
    let look = light.look
    let floorLine = h * Room.floorLine
    var out: [RoomShape] = []
    func add(_ s: RoomShape) { out.append(s) }

    let win = Room.windowBox(look.window, size)
    let frame = max(5, win.width * 0.035)
    let innerW = win.width - frame * 2
    let innerH = win.height - frame * 2
    let arched = look.window == .arch || look.window == .tall
    let discSize = min(innerW, innerH * 1.2) * 0.22
    let night = light.sky.phase == .night
    let doorW = min(w * 0.06, h * 0.1)
    let doorH = min(floorLine * 0.78, doorW * 2.2)
    let doorLeft = Room.pxAt(Room.edge.x, w) - doorW / 2
    let firstNook = arrangement.rows[.nook]?.first
    let nookDrawn = Room.drawnAt(Room.nook.d, size)
    let lampX = Room.pxAt(firstNook.map { Room.lampAt($0, size) } ?? Room.nook.left, w)
    let props = Room.pastimeProps(size)
    let lampBase = Room.project(0, Room.nook.d - 0.1, size).py
    let lampH = nookDrawn * 2.1
    let shadeTop = lampBase - lampH - nookDrawn * 0.28
    let lit = light.lightsOn ? 1.0 : 0

    add(RoomShape("wall", 0, 0, w, floorLine + 2, z: 0, fill: .color(light.wall)))
    add(RoomShape("floor", 0, floorLine, w, h - floorLine, z: 1, fill: .vertical([light.floorA, light.floorB])))
    floorLines(&out, look, light, floorLine, w, h)
    add(RoomShape("lamplight-wall", lampX - w * 0.55, -h * 0.1, w * 1.1, floorLine + h * 0.1, z: 1, corners: .each(0, 0, w * 0.55, w * 0.55),
                  fill: .radial([(RGBA.rgb(240, 240, 240, 0.12), 0), (RGBA.rgb(240, 240, 240, 0.04), 0.7), (RGBA.rgb(240, 240, 240, 0), 1)]), opacity: lit))
    add(RoomShape("lamplight-floor", lampX - w * 0.45, floorLine - h * 0.05, w * 0.9, (h - floorLine) * 1.1, z: 1, corners: .ellipse,
                  fill: .radial([(RGBA.rgb(240, 240, 240, 0.1), 0), (RGBA.rgb(240, 240, 240, 0.03), 0.7), (RGBA.rgb(240, 240, 240, 0), 1)]), opacity: lit))
    let wallLight = light.windowWallLight
    add(RoomShape("window-light-wall", win.left - win.width * 0.35, win.top - win.height * 0.25, win.width * 1.7, win.height * 1.6, z: 1, corners: .ellipse,
                  fill: .radial([(wallLight.0, 0), (wallLight.0.opacity(0), 1)]), opacity: wallLight.1))
    let floorLight = light.windowLight
    add(RoomShape("window-light", win.cx - win.width * 1.3, floorLine + h * 0.04, win.width * 2.6, (h - floorLine) * 0.5, z: 2, corners: .ellipse,
                  fill: .radial([(floorLight.0, 0), (floorLight.0.opacity(0), 1)]), opacity: floorLight.1))

    RoomFixtures.lounge(&out, size, light, floorLine: floorLine, window: win, doorLeft: doorLeft, hangingPlant: look != .kitchen)
    RoomFixtures.decor(&out, size, light, floorLine: floorLine, window: win)

    let windowFrame = RoomShape("window-frame", win.left, win.top, win.width, win.height, z: 3,
                                corners: arched ? .each(win.width / 2, win.width / 2, 16, 16) : .radius(14), fill: .color(light.frame))
    add(windowFrame)
    let skyStops = light.skyStops
    var windowSky = RoomShape("window-sky", frame, frame, innerW, innerH, z: 3, corners: arched ? .each(innerW / 2, innerW / 2, 11, 11) : .radius(9),
                              fill: .vertical([skyStops.0, skyStops.1]), in: windowFrame)
    windowSky.clip = nil
    add(windowSky)
    if night {
      for (x, y, k) in stars {
        add(RoomShape("window-star", innerW * x, innerH * y, max(2, discSize * k), max(2, discSize * k), z: 3, corners: .ellipse,
                      fill: .color(RGBA.rgb(214, 218, 232, 0.75)), in: windowSky))
      }
    } else {
      add(RoomShape("window-cloud", innerW * 0.08, innerH * 0.18, innerW * 0.34, innerH * 0.13, z: 3, corners: .radius(999), fill: .color(light.cloud), in: windowSky))
      add(RoomShape("window-cloud", innerW * 0.52, innerH * 0.34, innerW * 0.28, innerH * 0.1, z: 3, corners: .radius(999), fill: .color(light.cloud), in: windowSky))
    }
    if light.sky.disc == .moon {
      let moon = RoomShape("window-moon", innerW * light.sky.discX - discSize * 0.38, innerH * light.sky.discY - discSize * 0.38, discSize * 0.76, discSize * 0.76,
                           z: 3, corners: .ellipse, fill: .color(RGBA(0xECEBE4)), in: windowSky)
      add(glow(moon, RGBA.rgb(236, 235, 228, 0.18), 22))
      add(moon)
    } else {
      let sun = light.sun
      let disc = RoomShape("window-sun", innerW * light.sky.discX - discSize / 2, innerH * light.sky.discY - discSize / 2, discSize, discSize,
                           z: 3, corners: .ellipse, fill: .color(sun.fill), in: windowSky)
      add(glow(disc, sun.glow, sun.radius))
      add(disc)
    }
    if look.window == .wide {
      for (x, y, ww, hh) in [(-0.05, 0.7, 0.5, 0.5), (0.38, 0.76, 0.42, 0.44), (0.7, 0.66, 0.42, 0.56)] {
        add(RoomShape("window-hedge", innerW * x, innerH * y, innerW * ww, innerH * hh, z: 3, corners: .ellipse, fill: .color(light.hedge), in: windowSky))
      }
    }
    let bars = mullions[look.window]!
    for x in bars.v {
      add(RoomShape("window-mullion", innerW * x - frame * 0.45, 0, frame * 0.9, innerH, z: 3, corners: .radius(frame), fill: .color(light.frame), in: windowSky))
    }
    for y in bars.h {
      add(RoomShape("window-mullion", 0, innerH * y, innerW, frame * 0.9, z: 3, corners: .radius(frame), fill: .color(light.frame), in: windowSky))
    }
    add(RoomShape("window-sill", win.cx - win.width * 0.62, win.top + win.height - 4, win.width * 1.24, max(8, frame * 1.6), z: 4, corners: .radius(20), fill: .color(light.sill)))

    var door = RoomShape("door", doorLeft, floorLine - doorH, doorW, doorH + 2, z: 3, corners: .radius(2), fill: .color(light.door))
    door.stroke = (light.doorRing, 6)
    add(door)
    add(RoomShape("door-panel", doorW * 0.13, doorH * 0.07, doorW * 0.74, doorH * 0.85, z: 3, fill: .horizontal([RGBA.rgb(255, 255, 255, 0.025), RGBA.rgb(255, 255, 255, 0)]), in: door))
    add(RoomShape("door-knob", doorW * 0.18, doorH * 0.55, max(4, doorW * 0.1), max(4, doorW * 0.1), z: 3, corners: .ellipse, fill: .color(light.knob), in: door))

    for row in arrangement.rows[.lounge] ?? [] { RoomFurniture.sofa(&out, row, size, light) }
    for row in arrangement.rows[.work] ?? [] { RoomFurniture.desk(&out, row, size, light) }

    add(RoomShape("lamp-glow", lampX - lampH * 0.9, shadeTop - lampH * 0.62, lampH * 1.8, lampH * 1.8, z: 2, corners: .ellipse,
                  fill: .radial([(RGBA.rgb(240, 240, 240, 0.26), 0), (RGBA.rgb(240, 240, 240, 0), 1)]), opacity: lit))
    add(RoomShape("lamp-pole", lampX - 2, lampBase - lampH, 4, lampH, z: Room.depthZ(Room.nook.d - 0.1), corners: .radius(2), fill: .color(light.metal)))
    var shade = RoomShape("lamp-shade", lampX - nookDrawn * 0.38, shadeTop, nookDrawn * 0.76, nookDrawn * 0.42, z: Room.depthZ(Room.nook.d - 0.1) + 1,
                          corners: .each(nookDrawn * 0.3, nookDrawn * 0.3, nookDrawn * 0.12, nookDrawn * 0.12), fill: .color(light.shade))
    if light.lightsOn { add(glow(shade, RGBA.rgb(240, 240, 240, 0.4), 22, dy: 8)) }
    add(shade)
    shade.name = "lamp-shade-stripes"
    for i in stride(from: 5.0, to: shade.rect.width, by: 6) {
      add(RoomShape("lamp-shade-stripe", i, 0, 1, shade.rect.height, z: shade.z, fill: .color(RGBA.rgb(110, 110, 110, 0.1)), in: shade))
    }
    add(RoomShape("lamp-foot", lampX - nookDrawn * 0.2, lampBase - 4, nookDrawn * 0.4, 7, z: Room.depthZ(Room.nook.d - 0.1), corners: .radius(4), fill: .color(light.metal)))
    for row in arrangement.rows[.nook] ?? [] { RoomFurniture.basket(&out, row, size, light) }

    if props.counter { RoomFurniture.counter(&out, size, light) }
    RoomFurniture.tv(&out, size, light)
    for pouf in props.poufs { RoomFurniture.pouf(&out, pouf, size, light) }
    if let chair = props.armchair { RoomFurniture.armchair(&out, chair, size, light) }
    if let cushion = props.cushion { RoomFurniture.cushion(&out, cushion, size, light) }
    return out
  }

  static func glow(_ shape: RoomShape, _ colour: RGBA, _ radius: Double, dy: Double = 0) -> RoomShape {
    var g = shape
    g.name = shape.name + "-glow"
    g.rect = shape.rect.insetBy(dx: -radius, dy: -radius).offsetBy(dx: 0, dy: dy)
    g.corners = .ellipse
    g.fill = .radial([(colour, 0), (colour, 0.35), (colour.opacity(0), 1)])
    return g
  }

  static func floorLines(_ out: inout [RoomShape], _ look: RoomLook, _ light: RoomLight, _ floorLine: Double, _ w: Double, _ h: Double) {
    let height = h - floorLine
    for i in 1..<4 {
      out.append(RoomShape("floor-plank", 0, floorLine + height * 0.25 * Double(i), w, 1, z: 1, fill: .color(RGBA.rgb(110, 110, 110, 0.08))))
    }
    for i in 0..<4 {
      out.append(RoomShape("floor-seam", w * (0.125 + 0.25 * Double(i)), floorLine, 1, height, z: 1, fill: .color(RGBA.rgb(110, 110, 110, 0.06))))
    }
    guard look == .kitchen else { return }
    var x = 0.05
    while x < 1 {
      out.append(RoomShape("floor-line", w * x, floorLine, 1, height, z: 1, fill: .color(light.floorLines)))
      x += 0.05
    }
    var y = 0.16
    while y < 1 {
      out.append(RoomShape("floor-line", 0, floorLine + height * y, w, 1, z: 1, fill: .color(light.floorLines)))
      y += 0.16
    }
  }
}
