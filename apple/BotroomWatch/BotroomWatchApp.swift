import SwiftUI

@main
struct BotroomWatchApp: App {
  @State private var recorder = WatchRecorder()
  @State private var quickLaunchBanner: String?

  var body: some Scene {
    WindowGroup {
      WatchHomeView(recorder: recorder, quickLaunchBanner: $quickLaunchBanner)
        .onOpenURL { url in
          guard url.scheme?.lowercased() == "botroom-watch" else { return }
          if url.host?.lowercased() == "record" {
            Task { await recorder.start() }
          } else {
            quickLaunchBanner = "Tap Dictate Request to speak to \(recorder.session.selectedBotName)"
          }
        }
    }
  }
}
