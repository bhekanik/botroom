import SwiftUI

struct WatchRecordingCard: View {
  let recorder: WatchRecorder
  let startedAt: Date
  @State private var level: Float = 0

  private var isVoiceTurn: Bool { recorder.activeMode == .voiceTurn }
  private var accent: Color { isVoiceTurn ? .orange : .red }

  var body: some View {
    VStack(spacing: 10) {
      HStack(spacing: 6) {
        Circle()
          .fill(accent)
          .frame(width: 8, height: 8)
          .accessibilityHidden(true)
        Text(isVoiceTurn ? "Listening" : "Recording")
          .font(.caption.weight(.semibold))
          .foregroundStyle(accent)
      }
      Text(startedAt, style: .timer)
        .font(.system(.title2, design: .rounded).monospacedDigit().weight(.semibold))
      ProgressView(value: Double(level), total: 1)
        .tint(accent)
        .padding(.horizontal, 8)
        .accessibilityHidden(true)
      Button(role: isVoiceTurn ? nil : .destructive) {
        recorder.stop()
      } label: {
        Label(
          isVoiceTurn ? "Send" : "Stop & Send",
          systemImage: isVoiceTurn ? "arrow.up.circle.fill" : "stop.fill"
        )
        .frame(maxWidth: .infinity)
      }
      .buttonStyle(.borderedProminent)
      .tint(accent)
      Button(isVoiceTurn ? "Cancel" : "Discard", role: .cancel) {
        recorder.discard()
      }
      .font(.caption)
      .foregroundStyle(.secondary)
    }
    .task {
      while !Task.isCancelled && recorder.startedAt != nil {
        level = recorder.currentLevel()
        try? await Task.sleep(for: .milliseconds(120))
      }
      level = 0
    }
  }
}
