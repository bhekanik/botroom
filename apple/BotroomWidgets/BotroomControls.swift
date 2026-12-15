#if os(iOS)
import SwiftUI
import WidgetKit

struct TalkToBotroomControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "xyz.planetaryescape.Botroom.control.voice") {
      ControlWidgetButton(action: OpenVoiceModeIntent()) {
        Label("Talk to Botroom", systemImage: "mic.fill")
      }
    }
    .displayName("Talk to Botroom")
    .description("Open hands-free voice mode with your assistant.")
  }
}

struct CallBotroomControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "xyz.planetaryescape.Botroom.control.call") {
      ControlWidgetButton(action: CallBotIntent()) {
        Label("Call Botroom", systemImage: "phone.fill")
      }
    }
    .displayName("Call Botroom")
    .description("Start a live voice call in Botroom.")
  }
}

struct RecordMeetingControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "xyz.planetaryescape.Botroom.control.meeting") {
      ControlWidgetButton(action: RecordMeetingIntent()) {
        Label("Record Meeting", systemImage: "waveform")
      }
    }
    .displayName("Record Meeting")
    .description("Capture a meeting and send notes and action items to your bot.")
  }
}
#endif
