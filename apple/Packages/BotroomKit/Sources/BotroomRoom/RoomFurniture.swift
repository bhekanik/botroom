import SwiftUI

enum RoomFurniture {
  static func counter(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight) {
    let c = Room.counter
    let left = max(0, Room.pxAt(c.x0, size.w) - size.w * 0.03)
    let right = Room.pxAt(c.x1, size.w)
    let base = Room.project(0, c.d, size).py
    let drawn = Room.drawnAt(c.spot, size)
    let height = base - (Room.project(0, c.spot, size).py - drawn * 0.3)
    let lip = max(6, size.h * 0.01)
    let z = Room.depthZ(c.d)
    let machineW = min((right - left) * 0.68, drawn * 0.85)
    let machineH = machineW * 0.88
    let front = RoomShape("counter-front", left, base - height, right - left, height, z: z, corners: .radius(2), fill: .horizontal([light.wood, RGBA.mix(light.wood, RGBA(0x000000), 0.88)]))
    out.append(front)
    var panel = RoomShape("counter-panel", (right - left) * 0.1, height * 0.2, (right - left) * 0.8, height * 0.68, z: z, corners: .radius(3), fill: .color(RGBA(0, 0)), in: front)
    panel.stroke = (RGBA.rgb(0, 0, 0, 0.16), 1)
    out.append(panel)
    out.append(RoomShape("counter-top", left - lip * 0.4, base - height - lip * 0.6, right - left + lip * 0.8, lip * 0.8, z: z + 1, corners: .radius(2), fill: .color(light.woodTop)))
    RoomFixtures.coffeeMachine(&out, light, left: left + (right - left) * 0.1, top: base - height - lip * 0.6 - machineH, width: machineW, height: machineH, z: z + 2)
    out.append(RoomShape("counter-cup", left + (right - left) * 0.83, base - height - lip * 0.6 - machineW * 0.28, machineW * 0.2, machineW * 0.28, z: z + 2,
                         corners: .each(2, 2, 4, 4), fill: .color(light.cup)))
    switch light.look.counter {
    case .trolley:
      for at in [0.2, 0.8] {
        out.append(RoomShape("trolley-wheel", left + (right - left) * at - lip * 0.8, base - lip * 0.8, lip * 1.6, lip * 1.6, z: z + 1, corners: .ellipse, fill: .color(light.metal)))
      }
    case .sink:
      out.append(RoomShape("sink-tap", left + (right - left) * 0.86 - machineW * 0.12, base - height - lip * 0.6 - machineW * 0.55, machineW * 0.24, machineW * 0.55, z: z + 2,
                           corners: .each(machineW * 0.12, machineW * 0.12, 0, 0), fill: .color(light.metal)))
    case .bench:
      out.append(RoomShape("bench-rail", left + lip, base - height * 0.42, right - left - lip * 2, max(3, lip * 0.5), z: z + 1, corners: .radius(lip), fill: .color(light.metal)))
    case .kettle: break
    }
  }

  static func tv(_ out: inout [RoomShape], _ size: SceneSize, _ light: RoomLight) {
    let drawn = Room.drawnAt(Room.tv.d, size)
    let feet = Room.project(0, Room.tv.d, size).py
    let cx = Room.pxAt(Room.tv.x, size.w)
    let k = size.isCompact ? 0.78 : 1
    let standW = drawn * 0.78 * k
    let standH = drawn * 0.28 * k
    let screenW = min(drawn * 1.28 * k, (size.w - cx) * 1.7)
    let screenH = screenW * 0.68
    let z = Room.depthZ(Room.tv.d)
    let screenTop = feet - standH - screenH - drawn * 0.06
    out.append(RoomShape("tv-glow", cx - screenW * 1.9, screenTop - screenH * 0.4, screenW * 2.2, screenH * 1.9, z: z - 1, corners: .ellipse,
                         fill: .radial([(RGBA.rgb(150, 175, 230, 0.16), 0), (RGBA.rgb(150, 175, 230, 0), 1)]), opacity: 0.8))
    let stand = RoomShape("tv-stand", cx - standW / 2, feet - standH, standW, standH, z: z, corners: .radius(2), fill: .color(light.wood))
    out.append(stand)
    out.append(RoomShape("tv-stand-shelf", standW * 0.09, standH * 0.24, standW * 0.82, standH * 0.46, z: z, fill: .color(RGBA.rgb(16, 16, 16, 0.48)), in: stand))
    var frame = RoomShape("tv-frame", cx - screenW / 2, screenTop, screenW, screenH, z: z + 1, corners: .radius(3), fill: .color(light.tv))
    frame.stroke = (RGBA(0x303B3B), 2)
    out.append(frame)
    let screen = RoomShape("tv-screen", screenW * 0.07, screenH * 0.1, screenW * 0.86, screenH * 0.8, z: z + 1, corners: .radius(2),
                           fill: .vertical([RGBA(0x263F57), RGBA(0x7C9E9B)]), in: frame)
    out.append(screen)
    let sw = screen.rect.width, sh = screen.rect.height
    var orbit = RoomShape("tv-orbit", sw * -0.2, sh * 0.25, sw * 0.65, sh * 0.08, z: z + 1, corners: .ellipse,
                          fill: .color(RGBA.rgb(206, 229, 217, 0.35)), in: screen)
    orbit.ambient = .orbit
    out.append(orbit)
    out.append(RoomShape("tv-planet", sw * 0.58, sh * 0.18, sw * 0.21, sw * 0.21, z: z + 1, corners: .ellipse, fill: .color(RGBA(0xE4D6B1)), in: screen))
    var land = RoomShape("tv-landscape", sw * -0.1, sh * 0.67, sw * 1.2, sh * 0.6, z: z + 1, corners: .each(sw * 0.6, sw * 0.72, 0, 0), fill: .color(RGBA(0x294A4B)), in: screen)
    land.rotation = -12
    var ridge = land
    ridge.name = "tv-ridge"
    ridge.rect = land.rect.offsetBy(dx: 18, dy: -5)
    ridge.fill = .color(RGBA(0x44676A))
    out.append(ridge)
    out.append(land)
    out.append(RoomShape("tv-neck", cx - drawn * 0.05, screenTop + screenH - 2, drawn * 0.1, drawn * 0.1, z: z, corners: .radius(3), fill: .color(light.tv)))
  }

  static func pouf(_ out: inout [RoomShape], _ spot: RoomSpot, _ size: SceneSize, _ light: RoomLight) {
    let drawn = Room.drawnAt(spot.d, size)
    let feet = Room.project(0, spot.d, size).py
    let cx = Room.pxAt(spot.x, size.w)
    let w = drawn * 0.78, h = drawn * 0.3
    out.append(RoomShape("pouf", cx - w / 2, feet - h * 0.9, w, h, z: Room.depthZ(spot.d - 0.02), corners: .radius(4), fill: .vertical([light.cloth, RGBA.mix(light.cloth, RGBA(0x000000), 0.88)])))
  }

  static func armchair(_ out: inout [RoomShape], _ spot: RoomSpot, _ size: SceneSize, _ light: RoomLight) {
    let drawn = Room.drawnAt(spot.d, size)
    let feet = Room.project(0, spot.d, size).py
    let cx = Room.pxAt(spot.x, size.w)
    let w = drawn * 1.15
    let arm = drawn * 0.3
    let front = Room.depthZ(spot.d + 0.06)
    out.append(RoomShape("chair-back", cx - w / 2, feet - drawn * 0.98, w, drawn * 0.86, z: Room.depthZ(spot.d - 0.06), corners: .radius(5), fill: .color(light.cloth)))
    out.append(RoomShape("chair-seat", cx - w / 2 + arm * 0.4, feet - drawn * 0.24, w - arm * 0.8, drawn * 0.34, z: front, corners: .radius(3), fill: .color(light.clothLight)))
    out.append(RoomShape("chair-arm", cx - w / 2 - arm * 0.25, feet - drawn * 0.5, arm, drawn * 0.6, z: front + 1, corners: .radius(3), fill: .color(light.cloth)))
    out.append(RoomShape("chair-arm", cx + w / 2 - arm * 0.75, feet - drawn * 0.5, arm, drawn * 0.6, z: front + 1, corners: .radius(3), fill: .color(light.cloth)))
  }

  static func cushion(_ out: inout [RoomShape], _ spot: RoomSpot, _ size: SceneSize, _ light: RoomLight) {
    let drawn = Room.drawnAt(spot.d, size)
    let feet = Room.project(0, spot.d, size).py
    let cx = Room.pxAt(spot.x, size.w)
    let w = drawn * 1.1, h = drawn * 0.3
    out.append(RoomShape("cushion", cx - w / 2, feet - h * 0.75, w, h, z: Room.depthZ(spot.d - 0.05), corners: .radius(4), fill: .vertical([light.cloth, RGBA.mix(light.cloth, RGBA(0x000000), 0.88)])))
  }

  static func sofa(_ out: inout [RoomShape], _ row: FurnitureRow, _ size: SceneSize, _ light: RoomLight) {
    let drawn = Room.drawnAt(row.d, size)
    let feet = Room.project(0, row.d, size).py
    let left = Room.pxAt(row.x0, size.w)
    let right = Room.pxAt(row.x1, size.w)
    let arm = drawn * 0.34
    let front = Room.depthZ(row.d + 0.06)
    let back = RoomShape("sofa-back", left, feet - drawn * 0.92, right - left, drawn * 0.84, z: Room.depthZ(row.d - 0.06), corners: .radius(5), fill: .color(light.cloth))
    out.append(back)
    for seam in [0.33, 0.66] {
      out.append(RoomShape("sofa-seam", back.rect.width * seam, 0, 1, back.rect.height, z: back.z, fill: .color(RGBA.rgb(0, 0, 0, 0.18)), in: back))
    }
    var pillow = RoomShape("sofa-pillow", back.rect.width * 0.77, back.rect.height * 0.33, back.rect.width * 0.16, back.rect.height * 0.58, z: back.z,
                           corners: .radius(3), fill: .color(RGBA(0x4B4B4B)), in: back)
    pillow.rotation = 8
    pillow.clip = nil
    out.append(pillow)
    let legTop = feet - drawn * 0.24 + drawn * 0.36 * 0.9
    for x in [left + arm * 0.5 + (right - left - arm) * 0.08, right - arm * 0.5 - (right - left - arm) * 0.08 - 4] {
      out.append(RoomShape("sofa-leg", x, legTop, 4, drawn * 0.36 * 0.38, z: front - 1, fill: .color(light.wood)))
    }
    let seat = RoomShape("sofa-seat", left + arm * 0.5, feet - drawn * 0.24, right - left - arm, drawn * 0.36, z: front, corners: .radius(3), fill: .color(light.clothLight))
    out.append(seat)
    out.append(RoomShape("sofa-seat-edge", 0, seat.rect.height - 2, seat.rect.width, 2, z: front, fill: .color(light.cloth), in: seat))
    out.append(RoomShape("sofa-arm", left - arm * 0.3, feet - drawn * 0.46, arm, drawn * 0.58, z: front + 1, corners: .radius(3), fill: .color(light.cloth)))
    out.append(RoomShape("sofa-arm", right - arm * 0.7, feet - drawn * 0.46, arm, drawn * 0.58, z: front + 1, corners: .radius(3), fill: .color(light.cloth)))
  }

  static func desk(_ out: inout [RoomShape], _ row: FurnitureRow, _ size: SceneSize, _ light: RoomLight) {
    let top = Room.deskTop(row.d, size)
    let bottom = Room.project(0, row.d, size).py
    let left = Room.pxAt(row.x0, size.w)
    let right = Room.pxAt(row.x1, size.w)
    let lip = max(7, size.h * 0.012)
    let z = Room.depthZ(row.d)
    let front = RoomShape("desk-front", left, top + lip * 0.2, right - left, bottom - top - lip * 0.2, z: z, corners: .radius(1), fill: .color(RGBA(0, 0)))
    let fw = front.rect.width, fh = front.rect.height
    out.append(RoomShape("desk-leg", fw * 0.1 - fw * 0.05 * 0.1, 0, fw * 0.05, fh, z: z, fill: .color(light.wood), in: front))
    out.append(RoomShape("desk-leg", fw * 0.9 - fw * 0.05 * 0.9, 0, fw * 0.05, fh, z: z, fill: .color(light.wood), in: front))
    out.append(RoomShape("desk-apron", 0, 0, fw, fh * 0.12, z: z, fill: .color(light.wood), in: front))
    out.append(RoomShape("desk-top", left - lip * 0.6, top - lip * 0.5, right - left + lip * 1.2, lip * 0.8, z: z + 1, corners: .radius(1),
                         fill: .vertical([light.woodTop, light.woodTop, RGBA.mix(light.woodTop, RGBA(0x000000), 0.84)])))
  }

  static func basket(_ out: inout [RoomShape], _ row: FurnitureRow, _ size: SceneSize, _ light: RoomLight) {
    let drawn = Room.drawnAt(row.d, size)
    let feet = Room.project(0, row.d, size).py
    let left = Room.pxAt(row.x0, size.w) - drawn * 0.4
    let right = Room.pxAt(row.x1, size.w) + drawn * 0.4
    out.append(RoomShape("basket-back", left, feet - drawn * 0.46, right - left, drawn * 0.5, z: Room.depthZ(row.d - 0.1), corners: .ellipse, fill: .color(light.basketA)))
    let front = RoomShape("basket-front", left, feet - drawn * 0.22, right - left, drawn * 0.38, z: Room.depthZ(row.d + 0.1),
                          corners: .each(drawn * 0.14, drawn * 0.14, drawn * 0.32, drawn * 0.32), fill: .color(light.basketB))
    out.append(front)
    var y = 3.0
    while y < front.rect.height {
      out.append(RoomShape("basket-weave", 0, y, front.rect.width, 1, z: front.z, fill: .color(RGBA.rgb(110, 110, 110, 0.14)), in: front))
      y += 4
    }
  }
}
