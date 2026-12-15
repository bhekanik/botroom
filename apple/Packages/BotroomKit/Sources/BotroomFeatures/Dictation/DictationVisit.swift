import BotroomCore
import SwiftUI

struct DictationVisit: ViewModifier {
  let room: RoomStore?
  var interruptRecordingOnEnter = false
  @State private var visit = UUID()
  @Environment(\.scenePhase) private var scenePhase

  private var store: DictationStore? { room?.voicePreferences.dictation }

  func body(content: Content) -> some View {
    content
      .onAppear {
        store?.enter(visit, interruptRecording: interruptRecordingOnEnter)
        store?.prepare()
      }
      .onDisappear { store?.leave(visit) }
      .onChange(of: scenePhase) { _, phase in if phase == .background { store?.interrupt() } }
      .onChange(of: store?.phase) { _, phase in
        switch phase {
        case .recording: AccessibilityNotification.Announcement("Listening").post()
        case .transcribing: AccessibilityNotification.Announcement("Transcribing").post()
        default: break
        }
      }
  }
}
