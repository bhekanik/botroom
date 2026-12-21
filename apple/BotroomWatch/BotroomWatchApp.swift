import SwiftUI

@main
struct BotroomWatchApp: App {
  @State private var recorder = WatchRecorder()
  @State private var speaker = WatchSpeaker()
  @State private var quickLaunchBanner: String?

  var body: some Scene {
    WindowGroup {
      WatchHomeView(recorder: recorder, speaker: speaker, quickLaunchBanner: $quickLaunchBanner)
        .onAppear {
          recorder.session.onBotReply = { _, text, turnId in
            if speaker.autoSpeak {
              speaker.speak(text, turnId: turnId)
            }
          }
        }
        .onOpenURL { url in
          guard url.scheme?.lowercased() == "botroom-watch" else { return }
          if url.host?.lowercased() == "record" {
            Task { await recorder.start(mode: .voiceNote) }
          } else {
            quickLaunchBanner = nil
            speaker.stop()
            Task { await recorder.start(mode: .voiceTurn) }
          }
        }
    }
  }
}
