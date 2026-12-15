import SwiftUI
import TipKit

public struct QuickEntryTip: Tip {
  public init() {}

  public var title: Text {
    Text("Message any bot from anywhere")
  }

  public var message: Text? {
    Text("Press Control+Option+Space on your Mac to open the quick message bar without switching apps.")
  }

  public var image: Image? {
    Image(systemName: "command")
  }
}

public struct ShareToBotTip: Tip {
  public init() {}

  public var title: Text {
    Text("Share directly to any bot")
  }

  public var message: Text? {
    Text("Use the system Share sheet from Safari, Photos, or Files to send links and documents straight to a specific bot.")
  }

  public var image: Image? {
    Image(systemName: "square.and.arrow.up")
  }
}

public struct WatchDictationTip: Tip {
  public init() {}

  public var title: Text {
    Text("Dictate requests from Apple Watch")
  }

  public var message: Text? {
    Text("Add the Botroom complication to your Watch face to pick a bot and speak a request hands-free.")
  }

  public var image: Image? {
    Image(systemName: "applewatch")
  }
}

@MainActor
public enum BotroomTips {
  public static func configure() {
    try? Tips.configure([
      .displayFrequency(.daily),
    ])
  }
}
