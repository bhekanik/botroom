import BotroomContract
import BotroomCore
import BotroomDesign
import SwiftUI

struct MeetingCaptureSheet: View {
  let botId: String
  let botName: String
  let room: RoomStore
  let recorder: MeetingRecorder
  @State private var title = ""
  @State private var transcript = ""
  @State private var showTranscriptInput = false
  @State private var submitting = false
  @State private var problem: String?
  @State private var historyFailed = false
  private var meetings: [Components.Schemas.MeetingRecord] { room.meetingHistory[botId] ?? [] }
  @Environment(\.dismiss) private var dismiss

  private var formattedElapsed: String {
    let m = recorder.elapsedSeconds / 60
    let s = recorder.elapsedSeconds % 60
    return String(format: "%d:%02d", m, s)
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Meeting title (optional)", text: $title)
            .accessibilityIdentifier("meeting.title")

          if recorder.isRecording {
            VStack(alignment: .leading, spacing: 10) {
              HStack(spacing: 8) {
                Circle()
                  .fill(Palette.destructive)
                  .frame(width: 10, height: 10)
                Text("Recording · \(formattedElapsed)")
                  .font(Typography.name)
                  .monospacedDigit()
                  .foregroundStyle(Palette.foreground)
                Spacer()
              }
              ProgressView(value: recorder.level)
                .tint(Palette.primary)
              Text("Let people know you’re taking notes. Recording stays active in the background.")
                .font(Typography.caption)
                .foregroundStyle(Palette.muted)
              HStack(spacing: 12) {
                Button {
                  Haptics.play(.send)
                  stopAndSend()
                } label: {
                  Label("Stop & send to \(botName)", systemImage: "stop.circle.fill")
                    .font(Typography.meta.weight(.semibold))
                }
                .buttonStyle(.borderedProminent)
                .tint(Palette.primary)
                .foregroundStyle(Palette.primaryForeground)
                .disabled(submitting)
                .accessibilityIdentifier("meeting.stopSend")

                Button("Discard", role: .destructive) {
                  Haptics.play(.tap)
                  recorder.discard()
                }
                .disabled(submitting)
                .accessibilityIdentifier("meeting.discard")
              }
            }
            .padding(.vertical, 4)
          } else {
            Button {
              Haptics.play(.impact)
              Task { _ = await recorder.start(botName: botName) }
            } label: {
              ProfileRow(
                label: submitting ? "Transcribing & sending…" : "Start recording",
                help: "Captures audio and asks \(botName) for a summary, decisions, and action items."
              ) {
                Image(systemName: "mic.circle.fill")
                  .font(.system(size: 22))
                  .foregroundStyle(Palette.destructive)
              }
            }
            .buttonStyle(.plain)
            .disabled(submitting)
            .accessibilityIdentifier("meeting.record")

            Toggle("Paste transcript instead", isOn: $showTranscriptInput)
              .accessibilityIdentifier("meeting.pasteToggle")

            if showTranscriptInput {
              TextEditor(text: $transcript)
                .frame(minHeight: 110)
                .font(Typography.body)
                .accessibilityIdentifier("meeting.transcript")
              Button("Send transcript to \(botName)") {
                Haptics.play(.send)
                sendTranscript()
              }
              .disabled(submitting || transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              .accessibilityIdentifier("meeting.sendTranscript")
            }
          }

          if let error = problem ?? recorder.lastError {
            ProfileProblemText(error)
          }
        } header: {
          Text("Capture for \(botName)")
        }

        if historyFailed {
          Section {
            ProfileFailure(words: "Couldn’t load recent meetings.") { Task { await refreshHistory() } }
          }
        }
        if !meetings.isEmpty {
          Section("Recent meetings") {
            ForEach(meetings, id: \.id) { item in
              DisclosureGroup {
                if let summary = item.summary, !summary.isEmpty {
                  Text(summary)
                    .font(Typography.meta)
                    .foregroundStyle(Palette.foreground)
                    .textSelection(.enabled)
                } else if item.status == "processing" {
                  Text("\(botName) is extracting notes and action items…")
                    .font(Typography.meta)
                    .foregroundStyle(Palette.muted)
                } else if let error = item.error {
                  ProfileProblemText(error)
                }
              } label: {
                VStack(alignment: .leading, spacing: 2) {
                  Text(item.title)
                    .font(Typography.body)
                    .foregroundStyle(Palette.foreground)
                    .lineLimit(1)
                  Text(meetingMeta(item))
                    .font(Typography.caption)
                    .foregroundStyle(Palette.muted)
                }
              }
              .swipeActions(edge: .trailing) { deleteButton(item) }
              .contextMenu { deleteButton(item) }
            }
          }
        }
      }
      .groupForm()
      .navigationTitle("Meetings")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Done") { dismiss() }
        }
      }
      .task(id: botId) { await refreshHistory() }
    }
  }

  private func refreshHistory() async {
    let loaded = await room.refreshMeetings(botId: botId)
    if !Task.isCancelled { historyFailed = !loaded }
  }

  private func deleteButton(_ item: Components.Schemas.MeetingRecord) -> some View {
    Button("Delete", role: .destructive) {
      Task {
        if !(await room.deleteMeeting(id: item.id, botId: botId)) {
          problem = "Couldn’t delete the meeting."
        }
      }
    }
  }

  private func meetingMeta(_ item: Components.Schemas.MeetingRecord) -> String {
    let date = Date(timeIntervalSince1970: Double(item.createdAt) / 1000.0).formatted(date: .abbreviated, time: .shortened)
    switch item.status {
    case "processing": return "\(date) · Writing notes…"
    case "failed": return "\(date) · Failed"
    case "ready":
      if item.durationSec > 0 {
        let mins = max(1, Int((Double(item.durationSec) / 60.0).rounded()))
        return "\(date) · \(mins) min · Ready"
      }
      return "\(date) · Ready"
    default:
      return "\(date) · \(item.status)"
    }
  }

  private func stopAndSend() {
    guard let captured = recorder.stop() else {
      problem = "Recording was empty."
      return
    }
    submitting = true
    problem = nil
    let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    Task {
      let result = await room.submitMeetingAudio(
        botId: botId,
        title: cleanTitle.isEmpty ? nil : cleanTitle,
        durationSec: captured.durationSec,
        audio: captured.data
      )
      submitting = false
      switch result {
      case .success:
        title = ""
      case .failure(let error):
        problem = errorMessage(error)
      }
    }
  }

  private func sendTranscript() {
    let body = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !body.isEmpty else { return }
    submitting = true
    problem = nil
    let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    Task {
      let result = await room.submitMeetingTranscript(
        botId: botId,
        title: cleanTitle.isEmpty ? nil : cleanTitle,
        transcript: body
      )
      submitting = false
      switch result {
      case .success:
        title = ""
        transcript = ""
        showTranscriptInput = false
      case .failure(let error):
        problem = errorMessage(error)
      }
    }
  }

  private func errorMessage(_ failure: NotificationsFailure) -> String {
    switch failure {
    case .offline: return "You appear to be offline."
    case .signedOut: return "Sign in again to send meeting notes."
    case .refused(let code): return "Botroom refused that meeting upload (\(code))."
    case .muteRefused(let message): return message
    default: return "Could not send meeting notes. Check your speech settings and try again."
    }
  }
}
