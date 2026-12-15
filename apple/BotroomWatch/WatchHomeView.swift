import AVFAudio
import SwiftUI

struct WatchHomeView: View {
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityDifferentiateWithoutColor) private var differentiateWithoutColor
  let recorder: WatchRecorder
  @Binding var quickLaunchBanner: String?
  @State private var level: Float = 0

  private var session: WatchSessionManager { recorder.session }
  private var isRecording: Bool { recorder.startedAt != nil }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 10) {
          if let activeCall = session.activeCallBot {
            Label("On call: \(activeCall)", systemImage: "phone.fill")
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.green)
              .padding(.horizontal, 10)
              .padding(.vertical, 5)
              .background(.green.opacity(0.18), in: Capsule())
              .accessibilityLabel("On a call with \(activeCall)")
          } else if session.needsYouCount > 0 {
            Label("\(session.needsYouCount) waiting", systemImage: "hand.raised.fill")
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.orange)
              .padding(.horizontal, 10)
              .padding(.vertical, 5)
              .background(.orange.opacity(0.18), in: Capsule())
              .accessibilityLabel("\(session.needsYouCount) bots waiting for you")
          }

          if let quickLaunchBanner {
            Text(quickLaunchBanner)
              .font(.caption2)
              .foregroundStyle(.orange)
              .multilineTextAlignment(.center)
          }

          if let startedAt = recorder.startedAt {
            VStack(spacing: 10) {
              HStack(spacing: 6) {
                Circle()
                  .fill(.red)
                  .frame(width: 8, height: 8)
                  .accessibilityHidden(true)
                Text("Recording")
                  .font(.caption.weight(.semibold))
                  .foregroundStyle(.red)
              }
              Text(startedAt, style: .timer)
                .font(.system(.title2, design: .rounded).monospacedDigit().weight(.semibold))
              ProgressView(value: Double(level), total: 1)
                .tint(.red)
                .padding(.horizontal, 8)
                .accessibilityHidden(true)
              Button(role: .destructive) {
                recorder.stop()
              } label: {
                Label("Stop & Send", systemImage: "stop.fill")
                  .frame(maxWidth: .infinity)
              }
              .buttonStyle(.borderedProminent)
              .tint(.red)
              Button("Discard", role: .cancel) {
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
          } else {
            VStack(spacing: 8) {
              if session.bots.count > 1 {
                NavigationLink {
                  WatchBotPickerView(session: session)
                } label: {
                  HStack(spacing: 6) {
                    if differentiateWithoutColor || session.selectedBot?.needsYou == true {
                      Image(systemName: session.selectedBot?.needsYou == true ? "hand.raised.fill" : "checkmark.circle.fill")
                        .font(.caption2)
                        .foregroundStyle(session.selectedBot?.needsYou == true ? .orange : .green)
                        .accessibilityHidden(true)
                    } else {
                      Circle()
                        .fill(session.selectedBot?.needsYou == true ? .orange : .green)
                        .frame(width: 7, height: 7)
                        .accessibilityHidden(true)
                    }
                    Text(session.selectedBotName)
                      .font(.subheadline.weight(.semibold))
                      .lineLimit(1)
                    Spacer()
                    Image(systemName: "chevron.right")
                      .font(.caption2)
                      .foregroundStyle(.secondary)
                      .accessibilityHidden(true)
                  }
                  .padding(.horizontal, 10)
                  .padding(.vertical, 8)
                  .background(.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Active bot: \(session.selectedBotName)")
                .accessibilityHint("Double tap to switch bot")
              }

              TextFieldLink(prompt: Text("Ask \(session.selectedBotName)")) {
                VStack(spacing: 4) {
                  Image(systemName: "mic.fill")
                    .font(.title2.weight(.semibold))
                    .accessibilityHidden(true)
                  Text("Dictate Request")
                    .font(.headline)
                  Text("To \(session.selectedBotName)")
                    .font(.caption2)
                    .foregroundStyle(.white.opacity(0.85))
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
              } onSubmit: { text in
                quickLaunchBanner = nil
                session.sendDictatedMessage(text)
              }
              .buttonStyle(.borderedProminent)
              .tint(.orange)
              .accessibilityLabel("Dictate request to \(session.selectedBotName)")

              Button {
                quickLaunchBanner = nil
                Task { await recorder.start() }
              } label: {
                Label("Record Voice Note", systemImage: "waveform")
                  .font(.caption.weight(.medium))
                  .frame(maxWidth: .infinity)
              }
              .buttonStyle(.bordered)
              .disabled(recorder.isStarting)
              .accessibilityLabel("Record voice note for \(session.selectedBotName)")

              if !session.pendingMessages.isEmpty || session.pendingCount > 0 {
                let total = session.pendingMessages.count + session.pendingCount
                if session.isPhoneReachable {
                  HStack(spacing: 6) {
                    ProgressView()
                    Text(total == 1 ? "Sending 1 item…" : "Sending \(total) items…")
                      .font(.caption2)
                      .foregroundStyle(.secondary)
                  }
                } else {
                  Label(
                    total == 1 ? "Queued · iPhone offline" : "\(total) queued · iPhone offline",
                    systemImage: "iphone.slash"
                  )
                  .font(.caption2)
                  .foregroundStyle(.orange)
                  .multilineTextAlignment(.center)
                }
              } else if let sent = session.lastSentAt {
                Text("Sent to \(session.lastSentBotName ?? session.selectedBotName) \(sent, style: .relative) ago")
                  .font(.caption2)
                  .foregroundStyle(.secondary)
                  .multilineTextAlignment(.center)
              } else if !session.signedIn {
                Text("Open Botroom on iPhone to sync your bots.")
                  .font(.caption2)
                  .foregroundStyle(.secondary)
                  .multilineTextAlignment(.center)
              }

              if !session.waitingItems.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                  Text("Needs you")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .padding(.top, 4)
                    .accessibilityAddTraits(.isHeader)
                  ForEach(session.waitingItems.prefix(3)) { item in
                    VStack(alignment: .leading, spacing: 6) {
                      TextFieldLink(prompt: Text("Reply to \(item.botName)")) {
                        VStack(alignment: .leading, spacing: 2) {
                          HStack(spacing: 4) {
                            Image(systemName: "hand.raised.fill")
                              .font(.caption2)
                              .foregroundStyle(.orange)
                              .accessibilityHidden(true)
                            Text(item.botName)
                              .font(.caption2.weight(.semibold))
                              .lineLimit(1)
                            Spacer()
                            Image(systemName: "mic.fill")
                              .font(.caption2)
                              .foregroundStyle(.orange)
                              .accessibilityHidden(true)
                          }
                          Text(item.body)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                      } onSubmit: { text in
                        session.selectBot(id: item.botId)
                        session.sendDictatedMessage(text, toBotId: item.botId)
                      }
                      .buttonStyle(.plain)
                      .accessibilityLabel("Reply to \(item.botName): \(item.body)")

                      HStack(spacing: 6) {
                        ForEach(["Yes", "Approved", "Later"], id: \.self) { reply in
                          Button(reply) {
                            session.selectBot(id: item.botId)
                            session.sendDictatedMessage(reply, toBotId: item.botId)
                          }
                          .font(.caption2.weight(.medium))
                          .buttonStyle(.bordered)
                          .controlSize(.mini)
                          .accessibilityLabel("Send \(reply) to \(item.botName)")
                        }
                      }
                    }
                    .padding(8)
                    .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                  }
                }
              }
            }
          }

          if let error = recorder.errorMessage ?? session.transferError {
            Text(error)
              .font(.caption2)
              .foregroundStyle(.orange)
              .multilineTextAlignment(.center)
          }
        }
        .padding(.horizontal, 6)
      }
      .navigationTitle("Botroom")
    }
    .sensoryFeedback(.start, trigger: isRecording) { !$0 && $1 }
    .sensoryFeedback(.stop, trigger: isRecording) { $0 && !$1 }
    .sensoryFeedback(.success, trigger: session.lastSentAt)
    .sensoryFeedback(.selection, trigger: session.selectedBotId)
    .sensoryFeedback(.error, trigger: recorder.errorMessage ?? session.transferError) { _, new in new != nil }
    .onChange(of: scenePhase, initial: true) { _, phase in
      if phase == .active { session.queuePending() }
    }
    .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { notification in
      let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      if type == AVAudioSession.InterruptionType.began.rawValue { recorder.interrupted() }
    }
    .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.mediaServicesWereResetNotification)) { _ in
      recorder.interrupted()
    }
  }
}

private struct WatchBotPickerView: View {
  @Environment(\.dismiss) private var dismiss
  let session: WatchSessionManager

  var body: some View {
    List(session.bots) { bot in
      Button {
        session.selectBot(id: bot.id)
        dismiss()
      } label: {
        HStack(spacing: 8) {
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 5) {
              Text(bot.name)
                .font(.subheadline.weight(.medium))
                .lineLimit(1)
              if bot.needsYou {
                Image(systemName: "hand.raised.fill")
                  .font(.caption2)
                  .foregroundStyle(.orange)
                  .accessibilityHidden(true)
              }
            }
            if let label = bot.statusLabel, !label.isEmpty {
              Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            }
          }
          Spacer()
          if session.activeBotId == bot.id {
            Image(systemName: "checkmark")
              .font(.caption.weight(.bold))
              .foregroundStyle(.orange)
              .accessibilityHidden(true)
          }
        }
      }
      .accessibilityLabel(bot.needsYou ? "\(bot.name), needs you" : bot.name)
      .accessibilityAddTraits(session.activeBotId == bot.id ? [.isSelected] : [])
    }
    .navigationTitle("Choose Bot")
  }
}
