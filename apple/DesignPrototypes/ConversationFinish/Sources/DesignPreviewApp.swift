import BotroomDesign
import BotroomFaces
import SwiftUI

@main struct DesignPreviewApp: App {
  init() {
    Typography.registerFonts()
    #if os(macOS)
    if let path = PreviewOptions.value("--render") {
      do { try DesignCapture.render(to: path) }
      catch { print("Design capture failed: \(error)"); exit(1) }
      exit(0)
    }
    #endif
  }

  var body: some Scene {
    WindowGroup("Botroom design preview") {
      Group {
        if PreviewOptions.value("--screen") == "appearance" { DesignAppearance() }
        else { DesignRoom() }
      }
        .preferredColorScheme(PreviewOptions.value("--theme") == "dark" ? .dark : .light)
        .dynamicTypeSize(PreviewOptions.value("--type") == "ax3" ? .accessibility3 : .large)
        #if os(macOS)
        .frame(width: 1440, height: 900)
        #endif
    }
    #if os(macOS)
    .windowStyle(.hiddenTitleBar)
    .windowResizability(.contentSize)
    #endif
  }
}

enum PreviewOptions {
  static func value(_ flag: String) -> String? {
    let arguments = ProcessInfo.processInfo.arguments
    guard let index = arguments.firstIndex(of: flag), index + 1 < arguments.count else { return nil }
    return arguments[index + 1]
  }
}

struct DesignBot: Identifiable, Hashable {
  let id: String
  let name: String
  let preview: String
  let face: FaceSpec

  static let samples: [Self] = [
    .init(id: "butler", name: "ButlerBot", preview: "A slower Saturday, with room to breathe.", face: .init(body: .blob, color: .teal)),
    .init(id: "budget", name: "BudgetBot", preview: "Your monthly summary is ready.", face: .init(body: .pebble, color: .magenta)),
    .init(id: "travel", name: "TravelBot", preview: "I found three places near the coast.", face: .init(body: .drop, color: .tangerine)),
    .init(id: "work", name: "ProjectBot", preview: "The draft is ready for you to read.", face: .init(body: .squircle, color: .indigo)),
    .init(id: "inbox", name: "InboxBot", preview: "Which reply should I send?", face: .init(body: .capsule, color: .amber)),
    .init(id: "home", name: "HomeBot", preview: "The heating change needs your approval.", face: .init(body: .shield, color: .ivory)),
    .init(id: "research", name: "ResearchBot", preview: "I found the original source.", face: .init(body: .cloud, color: .green)),
    .init(id: "notes", name: "NotesBot", preview: "Your notes are ready to read.", face: .init(body: .diamond, color: .red)),
  ]
}

enum DesignType {
  #if os(macOS)
  static let body = Font.custom("Geist", size: 16, relativeTo: .body)
  static let name = Font.system(size: 15, weight: .semibold)
  static let preview = Font.system(size: 13)
  static let header = Font.system(size: 17, weight: .semibold)
  static let caption = Font.system(size: 12)
  #else
  static let body = Font.custom("Geist", size: 17, relativeTo: .body)
  static let name = Font.headline
  static let preview = Font.subheadline
  static let header = Font.headline
  static let caption = Font.caption
  #endif
  static let heading = Font.custom("Geist", size: 20, relativeTo: .title3).weight(.semibold)
}
