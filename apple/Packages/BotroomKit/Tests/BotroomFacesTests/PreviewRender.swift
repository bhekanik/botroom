import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers
@testable import BotroomFaces

@MainActor
@Suite struct PreviewRender {
  @Test(.enabled(if: ProcessInfo.processInfo.environment["FACES_PREVIEW"] != nil))
  func writesEveryBodyAtRest() throws {
    let colors = ColorID.allCases
    let styles = EyeStyle.allCases
    func grid(_ scheme: ColorScheme) -> some View {
      VStack(alignment: .leading, spacing: 8) {
        ForEach(0..<3, id: \.self) { row in
          HStack(spacing: 8) {
            ForEach(0..<4, id: \.self) { column in
              let index = row * 4 + column
              let body = BodyID.allCases[index]
              BotFace(spec: FaceSpec(body: body, color: colors[index % colors.count], eyes: styles[index % styles.count]), size: FaceSize.hero)
            }
          }
        }
        HStack(spacing: 8) {
          ForEach([FaceSize.transcript, FaceSize.header, FaceSize.row, FaceSize.roster], id: \.self) { size in
            BotFace(spec: FaceSpec(body: .blob, color: .sky), size: size)
          }
        }
      }
      .padding(16)
      .background(scheme == .dark ? Color(red: 0x0F / 255, green: 0x0D / 255, blue: 0x0B / 255) : Color(red: 0xF4 / 255, green: 0xF1 / 255, blue: 0xEC / 255))
      .environment(\.colorScheme, scheme)
    }
    let renderer = ImageRenderer(content: HStack(spacing: 0) { grid(.light); grid(.dark) })
    renderer.scale = 2
    let image = try #require(renderer.cgImage)
    let out = URL(filePath: #filePath).deletingLastPathComponent()
      .appending(path: "../../../../.build/faces-preview.png").standardized
    try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
    let destination = try #require(CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination))
    print("BotroomFaces preview: \(out.path)")
  }
}
