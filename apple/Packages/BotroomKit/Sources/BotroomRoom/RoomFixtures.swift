import SwiftUI

enum RoomFixtures {
  typealias Window = (left: Double, top: Double, width: Double, height: Double, cx: Double)

  static func lounge(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight, floorLine: Double, window win: Window, doorLeft: Double, hangingPlant: Bool) {
    let w = size.w, h = size.h
    let unit = min(w * 0.075, h * 0.13)
    let plantW = min(w * 0.085, h * 0.14, (doorLeft - win.left - win.width) * 0.7)
    let plantX = win.left + win.width + (doorLeft - win.left - win.width - plantW) / 2
    out.append(RoomShape("skirting", 0, floorLine - 5, w, 7, z: 2, fill: .color(light.skirting)))
    let panels = RoomShape("wall-panels", 0, floorLine * 0.65, w, floorLine * 0.35 - 5, z: 1, fill: .color(RGBA(0, 0)))
    out.append(RoomShape("wall-panels-top", 0, 0, w, 3, z: 1, fill: .color(RGBA.rgb(110, 110, 110, 0.12)), in: panels))
    var x = 0.0
    while x < w {
      out.append(RoomShape("wall-panel-line", x, 3, 1, panels.rect.height - 3, z: 1, fill: .color(RGBA.rgb(110, 110, 110, 0.05)), in: panels))
      x += w * 0.09
    }
    var rug = RoomShape("lounge-rug", w * 0.5, floorLine + h * 0.035, w * 0.41, h * 0.16, z: 2, corners: .radius(2), fill: .color(light.rug))
    rug.trapezoid = 0.09
    out.append(rug)
    var tvRug = RoomShape("tv-rug", w * 0.7, h * 0.84, w * 0.28, h * 0.12, z: 2, corners: .radius(2), fill: .color(light.rug), opacity: 0.8)
    tvRug.trapezoid = 0.09
    out.append(tvRug)
    watercooler(&out, light, RoomShape("watercooler", w * 0.035, floorLine - unit * 1.9, unit * 0.7, unit * 1.9, z: 3, fill: .color(RGBA(0, 0))))
    if size.isCompact {
      coffeeMachine(&out, light, left: w * 0.14, top: floorLine - unit * 0.84, width: unit, height: unit * 0.8, z: 3)
    }
    out.append(RoomShape("pendant-cord", w * 0.31, 0, 2, floorLine * 0.29, z: 2, fill: .color(light.lMetal)))
    out.append(RoomShape("pendant-pool", w * 0.14, floorLine * 0.12, w * 0.34, floorLine * 0.9, z: 2, corners: .ellipse,
                         fill: .radial([(RGBA.rgb(240, 240, 240, 0.12), 0), (RGBA.rgb(240, 240, 240, 0), 0.65)]), opacity: light.lightsOn ? 1 : 0.25))
    out.append(RoomShape("pendant", w * 0.31 - unit * 0.5, floorLine * 0.25, unit, unit * 0.35, z: 3, corners: .each(unit * 0.35, unit * 0.35, unit * 0.06, unit * 0.06),
                         fill: .color(RGBA(0x4A4A4A))))
    out.append(RoomShape("pendant-rim", w * 0.31 - unit * 0.5, floorLine * 0.25 + unit * 0.35 - (light.lightsOn ? 5 : 2), unit, light.lightsOn ? 5 : 2, z: 3,
                         corners: .radius(1), fill: .color(RGBA(0xF0F0F0, light.lightsOn ? 1 : 0.7))))
    guard hangingPlant else { return }
    out.append(RoomShape("plant-cord", plantX + plantW / 2, 0, 2, floorLine * 0.52, z: 3, fill: .color(light.metal)))
    let plant = RoomShape("lounge-plant", plantX, floorLine * 0.4, plantW, floorLine * 0.48, z: 4, fill: .color(RGBA(0, 0)))
    let pw = plant.rect.width, ph = plant.rect.height
    let pivot = CGPoint(x: plant.rect.midX, y: plant.rect.minY + ph * 0.15)
    var stem = RoomShape("plant-stem", pw * 0.44, ph * 0.1, 2, ph * 0.74, z: 4, fill: .color(light.leaf), in: plant).unclipped
    stem.ambient = .sway(pivot)
    out.append(stem)
    let leaves: [(Double, Double, Double, Double)] = [(0.15, 0, 0.34, 20), (0.49, 0, 0.34, -50), (0.15, 0.36, 0.33, 20), (0.49, 0.36, 0.33, -50), (0.25, 0.61, 0.28, 20), (0.52, 0.74, 0.28, -50)]
    for (lx, ly, lw, angle) in leaves {
      var leaf = RoomShape("plant-leaf", pw * lx, ph * ly, pw * lw, ph * 0.13, z: 4, corners: .each(pw * lw * 0.85, pw * lw * 0.05, pw * lw * 0.85, pw * lw * 0.05),
                           fill: .color(light.leaf), in: plant)
      leaf.rotation = angle
      leaf.ambient = .sway(pivot)
      out.append(leaf.unclipped)
    }
    out.append(RoomShape("plant-bowl", pw * 0.18, ph * 0.19, pw * 0.64, ph * 0.25, z: 4, corners: .each(2, 2, pw * 0.19, pw * 0.19), fill: .color(light.ceramic), in: plant).unclipped)
  }

  static func watercooler(_ out: inout [RoomShape], _ light: RoomLight, _ box: RoomShape) {
    let w = box.rect.width, h = box.rect.height
    var bottle = RoomShape("cooler-bottle", w * 0.14, 0, w * 0.72, h * 0.43, z: 3, corners: .radius(w * 0.08),
                           fill: .horizontal([RGBA.rgb(116, 177, 192, 0.35), RGBA.rgb(181, 221, 223, 0.65), RGBA.rgb(90, 148, 170, 0.5)]), in: box)
    bottle.stroke = (RGBA.rgb(164, 215, 222, 0.48), 1)
    out.append(bottle.unclipped)
    out.append(RoomShape("cooler-band", 0, bottle.rect.height * 0.35, bottle.rect.width, 2, z: 3, fill: .color(RGBA.rgb(193, 229, 232, 0.3)), in: bottle))
    out.append(RoomShape("cooler-band", 0, bottle.rect.height * 0.7 - 2, bottle.rect.width, 2, z: 3, fill: .color(RGBA.rgb(193, 229, 232, 0.3)), in: bottle))
    for (left, width, delay) in [(0.28, 0.12, 0.0), (0.58, 0.17, 1.6), (0.43, 0.10, 2.7)] {
      let bw = bottle.rect.width
      let diameter = max(2, bw * width)
      var bubble = RoomShape("cooler-bubble", bw * left, bottle.rect.height * 0.9 - diameter, diameter, diameter,
                             z: 3, corners: .ellipse, fill: .color(RGBA(0, 0)), in: bottle)
      bubble.stroke = (RGBA.rgb(224, 248, 245, 0.65), 1)
      bubble.ambient = .bubble(delay)
      out.append(bubble)
    }
    out.append(RoomShape("cooler-collar", w * 0.24, h * 0.41, w * 0.52, h * 0.06, z: 3, corners: .radius(2), fill: .color(RGBA(0x94B2B7)), in: box).unclipped)
    let cabinet = RoomShape("cooler-cabinet", 0, h * 0.46, w, h * 0.54, z: 3, corners: .radius(2), fill: .color(light.ceramic), in: box).unclipped
    out.append(cabinet)
    let cw = cabinet.rect.width, ch = cabinet.rect.height
    let recess = RoomShape("cooler-recess", cw * 0.2, ch * 0.15, cw * 0.6, ch * 0.5, z: 3, corners: .radius(3), fill: .color(RGBA(0x384344)), in: cabinet)
    out.append(recess)
    out.append(RoomShape("cooler-tap", recess.rect.width * 0.22, 0, recess.rect.width * 0.16, recess.rect.height * 0.32, z: 3, corners: .each(0, 0, 2, 2), fill: .color(RGBA(0x8EB7C9)), in: recess))
    out.append(RoomShape("cooler-tap", recess.rect.width * 0.65, 0, recess.rect.width * 0.16, recess.rect.height * 0.32, z: 3, corners: .each(0, 0, 2, 2), fill: .color(RGBA(0xBB8675)), in: recess))
    out.append(RoomShape("cooler-tray", cw * 0.17, ch * 0.65, cw * 0.66, ch * 0.09, z: 3, corners: .radius(2), fill: .horizontal([RGBA(0x414949), RGBA(0x7C8580), RGBA(0x414949)]), in: cabinet))
  }

  static func coffeeMachine(_ out: inout [RoomShape], _ light: RoomLight, left: Double, top: Double, width: Double, height: Double, z: Int) {
    var body = RoomShape("coffee-machine", left, top, width, height, z: z, corners: .radius(2), fill: .horizontal([RGBA(0x69756F), RGBA(0x35403E)]))
    body.stroke = (RGBA.rgb(175, 193, 179, 0.3), 1)
    out.append(body)
    let w = body.rect.width, h = body.rect.height
    out.append(RoomShape("coffee-display", w * 0.14, h * 0.12 + h * 0.16 * 0.175, w * 0.72 * 0.37, h * 0.16 * 0.65, z: z, corners: .radius(2), fill: .color(RGBA(0x192B29)), in: body))
    for i in 0..<2 {
      let d = w * 0.072
      out.append(RoomShape("coffee-light", w * (0.14 + 0.72 * (0.37 + 0.12 * Double(i + 1) + 0.1 * Double(i))), h * 0.2 - d / 2, d, d, z: z, corners: .ellipse, fill: .color(RGBA(0xC2D3A5)), in: body))
    }
    out.append(RoomShape("coffee-group", w * 0.19, h * 0.36, w * 0.62, h * 0.22, z: z, corners: .radius(2), fill: .color(RGBA(0x1D2928)), in: body))
    out.append(RoomShape("coffee-cup", w * 0.36, h * 0.6, w * 0.28, h * 0.25, z: z, corners: .each(1, 1, 5, 5), fill: .color(RGBA(0xF5F5F5)), in: body))
    for (left, delay) in [(0.275, 0.0), (0.45, 1.5), (0.625, 3.0)] {
      var curl = RoomShape("coffee-steam", w * left, h * -0.22, w * 0.13, h * 0.34,
                           z: z, corners: .ellipse,
                           fill: .radial([(RGBA.rgb(235, 236, 224, 0.36), 0), (RGBA.rgb(235, 236, 224, 0), 1)]), in: body).unclipped
      curl.ambient = .steam(delay)
      out.append(curl)
    }
    out.append(RoomShape("coffee-tray", w * 0.12, h * 0.86, w * 0.76, h * 0.07, z: z, corners: .radius(2), fill: .horizontal([RGBA(0x263632), RGBA(0x89948C), RGBA(0x263632)]), in: body))
  }

  static func decor(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight, floorLine: Double, window win: Window) {
    switch light.look {
    case .lounge: wallArt(&out, size, light, floorLine: floorLine)
    case .library: library(&out, size, light, floorLine: floorLine, window: win)
    case .kitchen: kitchen(&out, size, light, floorLine: floorLine, window: win)
    case .studio: studio(&out, size, light, floorLine: floorLine, window: win)
    }
  }

  static func wallArt(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight, floorLine: Double) {
    var art = RoomShape("lounge-art", size.w * 0.16, floorLine * 0.48, size.w * 0.25, min(size.h * 0.12, size.w * 0.13), z: 2, corners: .radius(5), fill: .color(light.wood))
    out.append(art)
    let inner = RoomShape("art-canvas", 5, 5, art.rect.width - 10, art.rect.height - 10, z: 2, corners: .radius(2), fill: .color(RGBA(0x9A9A9A)), in: art)
    art = inner
    var mat = inner
    mat.name = "art-mat"
    mat.fill = .color(RGBA(0, 0))
    mat.stroke = (RGBA(0xF4F4F4), 3)
    out.append(inner)
    let w = inner.rect.width, h = inner.rect.height
    out.append(RoomShape("art-sun", w * 0.61, h * 0.14, w * 0.2, w * 0.2, z: 2, corners: .ellipse, fill: .color(RGBA(0xF4F4F4)), in: inner))
    var hill = RoomShape("art-hill", w * -0.1, h - h * 1.3 + h * 0.65, w * 0.9, h * 1.3, z: 2, corners: .ellipse, fill: .color(RGBA(0x555555)), in: inner)
    hill.rotation = -15
    out.append(hill)
    var far = RoomShape("art-hill", w * 0.3, h - h * 1.3 + h * 0.85, w * 0.9, h * 1.3, z: 2, corners: .ellipse, fill: .color(RGBA(0x2E2E2E)), in: inner)
    far.rotation = -15
    out.append(far)
    out.append(mat)
  }

  static let spines: [(Double, Double)] = [(1, 0.86), (0.8, 0.94), (1.2, 0.78), (0.9, 1), (0.7, 0.84), (1.1, 0.9), (1, 0.72), (0.8, 0.96)]

  static func library(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight, floorLine: Double, window win: Window) {
    let left = size.w * 0.12
    let right = min(win.left - size.w * 0.04, size.w * 0.5)
    guard right - left >= 60 else { return }
    let unit = max(5, size.h * 0.012)
    let books = light.books
    for (s, y) in [floorLine * 0.44, floorLine * 0.74].enumerated() {
      var x = left + unit
      var i = 0
      while x < right - unit * 2 {
        let (kw, kh) = spines[(i + s * 3) % spines.count]
        let bw = unit * 1.5 * kw
        if (i + s) % 7 == 5 {
          x += unit * 2.5
          i += 1
          continue
        }
        let bh = floorLine * 0.2 * kh
        let book = RoomShape("book", x, y - bh, bw, bh, z: 2, corners: .radius(1), fill: .color(books[(i + s) % 3]))
        out.append(book)
        out.append(RoomShape("book-band", book.rect.width * 0.15, book.rect.height * 0.18, book.rect.width * 0.7, 1, z: 2, fill: .color(RGBA.rgb(221, 221, 221, 0.2)), in: book))
        x += bw + 1.5
        i += 1
      }
      out.append(RoomShape("shelf", left, y, right - left, unit, z: 2, corners: .radius(unit / 2), fill: .color(light.wood)))
    }
  }

  static func kitchen(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight, floorLine: Double, window win: Window) {
    let w = size.w, h = size.h
    let right = win.left - w * 0.03
    let tile = floorLine * 0.2
    let shelfY = floorLine * 0.42
    let unit = max(5, h * 0.011)
    let jarW = max(14, w * 0.022)
    let jars = [0.18, 0.26, 0.34, 0.44].map { w * $0 }.filter { $0 + jarW < right }
    let plantX = win.left + win.width + w * 0.035
    let pot = max(18, w * 0.032)
    let hang = floorLine * 0.3
    let splash = RoomShape("splashback", 0, floorLine - tile, max(0, right), tile + 2, z: 2, fill: .color(light.decorC))
    out.append(splash)
    var x = 23.0
    while x < splash.rect.width {
      out.append(RoomShape("tile-line", x, 0, 1, splash.rect.height, z: 2, fill: .color(RGBA.rgb(0, 0, 0, 0.05)), in: splash))
      x += 24
    }
    var y = 15.0
    while y < splash.rect.height {
      out.append(RoomShape("tile-line", 0, y, splash.rect.width, 1, z: 2, fill: .color(RGBA.rgb(0, 0, 0, 0.05)), in: splash))
      y += 16
    }
    if let last = jars.last {
      out.append(RoomShape("shelf", w * 0.16, shelfY, last + jarW - w * 0.16 + unit * 2, unit, z: 2, corners: .radius(unit / 2), fill: .color(light.wood)))
    }
    for (i, jx) in jars.enumerated() {
      let jh = jarW * (i % 2 == 1 ? 1.2 : 1.45)
      out.append(RoomShape("jar", jx, shelfY - jh, jarW, jh, z: 2, corners: .each(jarW * 0.3, jarW * 0.3, jarW * 0.2, jarW * 0.2), fill: .color(i % 2 == 1 ? light.decorB : light.decorA)))
    }
    out.append(RoomShape("plant-cord", plantX + pot / 2 - 1, 0, 2, hang, z: 2, fill: .color(light.metal)))
    func addLeaf(_ x: Double, _ y: Double, _ width: Double, _ height: Double) {
      var leaf = RoomShape("leaf", plantX + pot * x, hang + pot * y, pot * width, pot * height, z: 2, corners: .ellipse, fill: .color(light.leaf))
      leaf.ambient = .sway(CGPoint(x: leaf.rect.midX, y: leaf.rect.maxY))
      out.append(leaf)
    }
    for i in 0..<3 {
      addLeaf(-0.32 + Double(i % 2) * 0.14, 0.55 + Double(i) * 0.5, 0.62, 0.36)
    }
    for i in 0..<2 {
      addLeaf(0.7 - Double(i % 2) * 0.12, 0.62 + Double(i) * 0.52, 0.62, 0.36)
    }
    addLeaf(-0.1, -0.28, 0.6, 0.42)
    addLeaf(0.45, -0.32, 0.6, 0.44)
    out.append(RoomShape("plant-pot", plantX, hang, pot, pot * 0.85, z: 3, corners: .each(pot * 0.12, pot * 0.12, pot * 0.4, pot * 0.4), fill: .color(light.decorB)))
  }

  static func studio(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight, floorLine: Double, window win: Window) {
    let w = size.w, h = size.h
    let left = w * 0.13
    let right = min(win.left - w * 0.12, w * 0.36)
    guard right - left >= 60 else { return }
    let top = floorLine * 0.3
    let height = floorLine * 0.46
    let width = right - left
    let unit = max(4, h * 0.01)
    let sheetW = min(width * 0.4, w * 0.07)
    let board = RoomShape("pegboard", left, top, width, height, z: 2, corners: .radius(unit * 1.5), fill: .color(light.decorA))
    out.append(board)
    var py = 6.0
    while py < board.rect.height {
      var px = 6.0
      while px < board.rect.width {
        out.append(RoomShape("peg-hole", px - 1.2, py - 1.2, 2.4, 2.4, z: 2, corners: .ellipse, fill: .color(RGBA.rgb(0, 0, 0, 0.09)), in: board))
        px += 12
      }
      py += 12
    }
    out.append(RoomShape("tool", left + width * 0.12, top + height * 0.18, unit * 1.3, height * 0.55, z: 2, corners: .radius(unit), fill: .color(light.decorB)))
    out.append(RoomShape("tool", left + width * 0.26, top + height * 0.18, unit * 1.3, height * 0.42, z: 2, corners: .radius(unit), fill: .color(light.decorB)))
    var ring = RoomShape("tool-ring", left + width * 0.44, top + height * 0.22, height * 0.3, height * 0.3, z: 2, corners: .ellipse, fill: .color(RGBA(0, 0)))
    ring.stroke = (light.decorB, 4)
    out.append(ring)
    out.append(RoomShape("tool", left + width * 0.7, top + height * 0.16, width * 0.18, unit * 1.3, z: 2, corners: .radius(unit), fill: .color(light.decorB)))
    out.append(RoomShape("tool", left + width * 0.7, top + height * 0.36, width * 0.14, unit * 1.3, z: 2, corners: .radius(unit), fill: .color(light.decorB)))
    let sheet = RoomShape("sheet", right + w * 0.025, top + height * 0.06, sheetW, sheetW * 1.3, z: 2, corners: .radius(unit * 0.6), fill: .color(light.decorC))
    out.append(sheet)
    let line = RGBA.mix(light.decorA, light.decorB, light.k)
    out.append(RoomShape("sheet-line", sheetW * 0.15, sheetW * 0.3, sheetW * 0.7, 2, z: 2, corners: .radius(1), fill: .color(line), in: sheet))
    out.append(RoomShape("sheet-line", sheetW * 0.15, sheetW * 0.55, sheetW * 0.5, 2, z: 2, corners: .radius(1), fill: .color(line), in: sheet))
    var circle = RoomShape("sheet-circle", sheetW * 0.3, sheetW * 0.75, sheetW * 0.4, sheetW * 0.4, z: 2, corners: .ellipse, fill: .color(RGBA(0, 0)), in: sheet)
    circle.stroke = (light.decorB, 2)
    out.append(circle)
  }
}

extension RoomShape {
  var unclipped: RoomShape {
    var copy = self
    copy.clip = nil
    return copy
  }
}
