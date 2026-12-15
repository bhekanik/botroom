import BotroomCore
import BotroomFaces
import BotroomFaceStills
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

enum NotificationFaceStills {
  static let size: CGFloat = 64
  static let scale: CGFloat = 3

  static func faces(for bots: [RosterBot]) -> [FaceStillStore.Face] {
    bots.map { bot in
      let spec = RosterFace.spec(for: bot)
      return FaceStillStore.Face(botId: bot.id, specKey: "\(spec.body.rawValue)|\(spec.color.rawValue)|\(spec.eyes.rawValue)|\(spec.eyeScale)")
    }
  }

  static func sync(_ bots: [RosterBot], partition: String) {
    guard let store = FaceStillStore.shared() else { return }
    let specs = Dictionary(bots.map { ($0.id, RosterFace.spec(for: $0)) }, uniquingKeysWith: { first, _ in first })
    try? store.sync(partition: partition, faces: faces(for: bots)) { face, appearance in
      specs[face.botId].flatMap { png($0, appearance) }
    }
  }

  static func png(_ spec: FaceSpec, _ appearance: FaceStillStore.Appearance) -> Data? {
    let renderer = ImageRenderer(content: BotFace(spec: spec, size: size)
      .frame(width: size, height: size)
      .environment(\.colorScheme, appearance == .dark ? .dark : .light))
    renderer.scale = scale
    renderer.isOpaque = false
    guard let image = renderer.cgImage else { return nil }
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(destination, image, nil)
    return CGImageDestinationFinalize(destination) ? data as Data : nil
  }
}
