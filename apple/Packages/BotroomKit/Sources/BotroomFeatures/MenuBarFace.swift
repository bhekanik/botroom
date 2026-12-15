#if os(macOS)
import AppKit
import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

public struct MenuBarFaceLabel: View {
  let rooms: RoomHub
  @Bindable var account: AccountStore

  public init(rooms: RoomHub, account: AccountStore) {
    self.rooms = rooms
    self.account = account
  }

  public var body: some View {
    let glance = account.currentProfile.flatMap(rooms.room(for:)).map { MenuBarGlance(bots: $0.rosterBots, groups: $0.groups.summaries, attentionCount: $0.attentionCount) }
    let spec = glance?.face.map(RosterFace.spec(for:)) ?? Self.resting
    Image(nsImage: MenuBarFaceImage.make(spec, count: glance?.count ?? 0))
      .accessibilityLabel(Text(Self.label(glance)))
  }

  static let resting = FaceSpec(body: .blob, color: ColorID.allCases[0])

  static func label(_ glance: MenuBarGlance?) -> String {
    guard let glance else { return Copy.restingFace }
    switch (glance.pose, glance.place) {
    case (.needsYou, let place?): return Copy.needsYouFace(place, glance.count)
    case (.failed, let place?): return Copy.failedFace(place, glance.count)
    case (.working, let place?) where glance.count == 0: return Copy.workingFace(place)
    default: return glance.count > 0 ? Copy.waitingFace(glance.count) : Copy.restingFace
    }
  }
}

enum MenuBarFaceImage {
  static let faceSize: CGFloat = 18

  @MainActor static func make(_ spec: FaceSpec, count: Int) -> NSImage {
    let content = HStack(spacing: 3) {
      TemplateFace(spec: spec, size: faceSize)
      if count > 0 {
        Text("\(count)")
          .font(.system(size: 13, weight: .semibold).monospacedDigit())
          .foregroundStyle(.black)
      }
    }
    .frame(height: faceSize)
    let image = NSImage()
    for scale in [1.0, 2.0] {
      let renderer = ImageRenderer(content: content)
      renderer.scale = scale
      guard let cg = renderer.cgImage else { continue }
      let rep = NSBitmapImageRep(cgImage: cg)
      rep.size = NSSize(width: CGFloat(cg.width) / scale, height: CGFloat(cg.height) / scale)
      image.addRepresentation(rep)
      image.size = rep.size
    }
    image.isTemplate = true
    return image
  }
}

private struct TemplateFace: View {
  let spec: FaceSpec
  let size: CGFloat

  var body: some View {
    let face = StillFace.make(spec, size: Double(size))
    let silhouette = Path(face.silhouette)
    let eyes = face.eyes.map(Path.init)
    Canvas { context, _ in
      context.fill(silhouette, with: .color(.black))
      context.clip(to: silhouette)
      context.blendMode = .destinationOut
      for eye in eyes { context.fill(eye, with: .color(.black)) }
    }
    .frame(width: size, height: size)
  }
}
#endif
