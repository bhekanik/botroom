import Foundation

public enum Acknowledgements {
  public struct Item: Sendable { public let title: String; public let text: String }

  public static var all: [Item] {
    [
      Item(title: "Geist and Geist Mono", text: load("Geist-OFL", subdirectory: "Fonts")),
      Item(title: "OpenMausBot face engine", text: load("OpenMausBot-LICENSE", subdirectory: "Acknowledgements")),
      Item(title: "Textual", text: load("Textual-LICENSE", subdirectory: "Acknowledgements")),
      Item(title: "SwiftUI Math", text: load("SwiftUIMath-LICENSE", subdirectory: "Acknowledgements")),
      Item(title: "Swift Concurrency Extras", text: load("ConcurrencyExtras-LICENSE", subdirectory: "Acknowledgements")),
    ]
  }

  static func load(_ name: String, subdirectory: String) -> String {
    let url = Bundle.module.url(forResource: name, withExtension: "txt", subdirectory: subdirectory)
      ?? Bundle.module.url(forResource: name, withExtension: "txt")
    return url.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
  }
}
