import BotroomContract
import BotroomCore
import BotroomDesign
import SwiftUI

struct BotActivityView: View {
  let bot: RosterBot
  let name: String
  let room: RoomStore
  let openCard: (String) -> Void
  @State private var callsFailed = false
  private var recentCalls: [Components.Schemas.CallRecord] { room.callHistory[bot.id] ?? [] }
  @State private var capturingMeeting = false
  @State private var transcript: CallTranscriptTarget?
  @Environment(\.dismiss) private var dismiss

  private var work: BotWorkStore { room.botProfiles.work(forBot: bot.id) }
  private var requests: BotRequestsStore { room.botProfiles.requests(forBot: bot.id) }
  private var heartbeat: BotHeartbeatStore { room.botProfiles.heartbeat(forBot: bot.id) }
  private var mine: Bool { room.botProfiles.store(forBot: bot.id).value?.mine == true }

  private var hasDeliveries: Bool { !(work.value?.deliveries ?? []).isEmpty }
  private var hasPastRequests: Bool {
    guard let list = requests.list, list.available else { return false }
    return !list.past.isEmpty || list.next != nil
  }

  var body: some View {
    NavigationStack {
      Form {
        ProfileRows {
          DeliveriesSection(store: work, address: room.profile.address)
          PastRequestsSection(store: requests) { card in
            dismiss()
            openCard(card)
          }
          if mine { HeartbeatRunsSection(store: heartbeat) }
          if callsFailed {
            Section {
              ProfileFailure(words: "Couldn’t load recent calls.") { Task { await refreshCalls() } }
            }
          }
          if !recentCalls.isEmpty {
            Section("Recent calls (\(recentCalls.count))") {
              ForEach(recentCalls.prefix(15), id: \.id) { record in
                HStack {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(recentCallTitle(record))
                      .font(Typography.meta)
                      .foregroundStyle(Palette.foreground)
                    if let reason = record.reason, !reason.isEmpty {
                      Text(reason)
                        .font(Typography.caption)
                        .foregroundStyle(Palette.muted)
                        .lineLimit(2)
                    }
                    if record.hasTranscript == true {
                      ProfileAction("View transcript", identifier: "profile.call.transcript") {
                        transcript = CallTranscriptTarget(id: record.id, botName: record.botName)
                      }
                    }
                  }
                  Spacer(minLength: 8)
                  Text(Date(timeIntervalSince1970: Double(record.createdAt) / 1000.0).formatted(date: .abbreviated, time: .shortened))
                    .font(Typography.caption)
                    .foregroundStyle(Palette.muted)
                }
              }
            }
            .accessibilityIdentifier("profile.recentCalls")
          }
          Section("Meetings") {
            Button {
              Haptics.play(.tap)
              capturingMeeting = true
            } label: {
              ProfileRow(
                label: MeetingRecorder.installed?.isRecording == true ? "Recording meeting…" : "Capture meeting notes",
                help: "Record audio or paste a transcript for \(name)."
              ) {
                HStack(spacing: 6) {
                  if MeetingRecorder.installed?.isRecording == true {
                    Circle().fill(Palette.destructive).frame(width: 8, height: 8)
                  }
                  ProfileChevron()
                }
              }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("profile.meetings")
          }
          if work.value != nil, requests.list != nil, room.callHistory[bot.id] != nil, !callsFailed,
             !hasDeliveries, !hasPastRequests, recentCalls.isEmpty, !mine {
            Section {
              ProfileEmpty(words: "No deliveries, past requests, or recent calls for \(name) yet.", identifier: "activity.empty")
            }
          }
        }
      }
      .groupForm()
      .background(Palette.background)
      .navigationTitle("\(name) logs")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(Copy.done) { dismiss() }.accessibilityIdentifier("activity.close")
        }
      }
      .task(id: bot.id) {
        await work.watch()
      }
      .task(id: "\(bot.id):requests") {
        await requests.watch()
      }
      .task(id: "\(bot.id):heartbeat:\(mine)") {
        if mine { await heartbeat.watch() }
      }
      .task(id: "\(bot.id):calls") {
        await refreshCalls()
      }
      .sheet(item: $transcript) { CallTranscriptSheet(target: $0, room: room) }
      .sheet(isPresented: $capturingMeeting) {
        MeetingCaptureSheet(botId: bot.id, botName: name, room: room, recorder: MeetingRecorder.installed ?? MeetingRecorder())
      }
    }
    .profileSheetSize()
  }

  private func refreshCalls() async {
    let loaded = await room.refreshBotCalls(botId: bot.id)
    if !Task.isCancelled { callsFailed = !loaded }
  }

  private func recentCallTitle(_ record: Components.Schemas.CallRecord) -> String {
    let label = CallReason(rawValue: record.trigger)?.bannerTitle ?? "Call"
    if let answered = record.answeredAt, let ended = record.endedAt {
      let secs = max(1, Int((ended - answered) / 1000))
      return "\(label) · \(secs)s"
    }
    if record.status == "ended", record.answeredAt == nil {
      return record.endReason == .declined ? "\(label) · Declined" : "\(label) · Missed"
    }
    return label
  }
}
