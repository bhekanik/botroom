import Foundation

public struct FaceRGBA: Hashable, Sendable {
  public var red: Double, green: Double, blue: Double, alpha: Double

  init?(css: String) {
    let text = css.trimmingCharacters(in: .whitespaces)
    if text.hasPrefix("#"), text.count == 7, let value = UInt32(text.dropFirst(), radix: 16) {
      self.init(red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255, blue: Double(value & 0xFF) / 255, alpha: 1)
    } else if text.hasPrefix("rgba("), text.hasSuffix(")") {
      let parts = text.dropFirst(5).dropLast().split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
      guard parts.count == 4 else { return nil }
      self.init(red: parts[0] / 255, green: parts[1] / 255, blue: parts[2] / 255, alpha: parts[3])
    } else {
      return nil
    }
  }

  public init(red: Double, green: Double, blue: Double, alpha: Double) {
    (self.red, self.green, self.blue, self.alpha) = (red, green, blue, alpha)
  }
}

public enum FaceTheme: Sendable { case light, dark }

public struct FaceBubbleColors: Hashable, Sendable {
  public let background: FaceRGBA
  public let foreground: FaceRGBA
  public let border: FaceRGBA?

  public init(background: FaceRGBA, foreground: FaceRGBA, border: FaceRGBA? = nil) {
    self.background = background
    self.foreground = foreground
    self.border = border
  }
}

public struct FacePalette: Sendable {
  public let dark: [ColorID: FaceRGBA]
  public let light: [ColorID: FaceRGBA]
  public let bubbleDark: [ColorID: FaceBubbleColors]
  public let bubbleLight: [ColorID: FaceBubbleColors]
  public let eye: FaceRGBA
  public let ivoryEdge: FaceRGBA
  public let lightColors: Set<ColorID>

  public static let shared: FacePalette = {
    do {
      return try load(from: Bundle.module.url(forResource: "palette", withExtension: "json"))
    } catch {
      fatalError("BotroomFaces palette.json is missing or unreadable: \(error)")
    }
  }()

  public func body(_ color: ColorID, theme: FaceTheme) -> FaceRGBA {
    (theme == .light ? light : dark)[color]!
  }

  public func bubble(_ color: ColorID, theme: FaceTheme) -> FaceBubbleColors {
    (theme == .light ? bubbleLight : bubbleDark)[color]!
  }

  public func edge(_ color: ColorID, theme: FaceTheme) -> FaceRGBA? {
    theme == .light && color == .ivory ? ivoryEdge : nil
  }

  static func load(from url: URL?) throws -> FacePalette {
    struct File: Decodable {
      struct Entry: Decodable {
        let id: ColorID
        let dark: String
        let light: String
        let bubbleDark: String
        let bubbleDarkForeground: String
        let bubbleDarkBorder: String?
        let bubbleLight: String
        let bubbleLightForeground: String
        let bubbleLightBorder: String?
      }
      let colors: [Entry]
      let eye: String
      let ivoryEdge: String
      let lightColors: [ColorID]
    }
    guard let url else { throw CocoaError(.fileNoSuchFile) }
    let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
    func parse(_ css: String) throws -> FaceRGBA {
      guard let colour = FaceRGBA(css: css) else { throw CocoaError(.coderInvalidValue, userInfo: [NSDebugDescriptionErrorKey: css]) }
      return colour
    }
    var dark: [ColorID: FaceRGBA] = [:]
    var light: [ColorID: FaceRGBA] = [:]
    var bubbleDark: [ColorID: FaceBubbleColors] = [:]
    var bubbleLight: [ColorID: FaceBubbleColors] = [:]
    for entry in file.colors {
      dark[entry.id] = try parse(entry.dark)
      light[entry.id] = try parse(entry.light)
      bubbleDark[entry.id] = FaceBubbleColors(
        background: try parse(entry.bubbleDark),
        foreground: try parse(entry.bubbleDarkForeground),
        border: try entry.bubbleDarkBorder.map(parse)
      )
      bubbleLight[entry.id] = FaceBubbleColors(
        background: try parse(entry.bubbleLight),
        foreground: try parse(entry.bubbleLightForeground),
        border: try entry.bubbleLightBorder.map(parse)
      )
    }
    guard Set(dark.keys) == Set(ColorID.allCases) else {
      throw CocoaError(.coderValueNotFound, userInfo: [NSDebugDescriptionErrorKey: "palette.json does not cover every colour"])
    }
    return FacePalette(
      dark: dark,
      light: light,
      bubbleDark: bubbleDark,
      bubbleLight: bubbleLight,
      eye: try parse(file.eye),
      ivoryEdge: try parse(file.ivoryEdge),
      lightColors: Set(file.lightColors)
    )
  }
}
