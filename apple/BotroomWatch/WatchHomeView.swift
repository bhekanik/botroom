import AVFAudio
import SwiftUI

struct WatchHomeView: View {
  @Environment(\.scenePhase) private var scenePhase
  let recorder: WatchRecorder
  let speaker: WatchSpeaker
  @Binding var quickLaunchBanner: String?
  @State private var confirmsDiscard = false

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
            WatchRecordingCard(recorder: recorder, startedAt: startedAt)
          } else {
            mainHome
          }

          if let error = recorder.errorMessage ?? session.transferError {
            WatchErrorButton(message: error) { recorder.dismissError() }
          }
        }
        .padding(.horizontal, 6)
      }
      .navigationTitle("Botroom")
    }
    .sensoryFeedback(.start, trigger: isRecording) { !$0 && $1 }
    .sensoryFeedback(.stop, trigger: isRecording) { $0 && !$1 }
    .sensoryFeedback(.success, trigger: session.lastSentAt)
    .sensoryFeedback(.impact(weight: .medium), trigger: session.lastReplyAt)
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

  private func talkLabel(title: String, prompt: String) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(title).font(.headline).lineLimit(2)
      Text(speaker.isSpeaking ? "Speaking" : session.awaitingReplyBotId != nil ? "Thinking" : prompt)
        .font(.caption2)
        .foregroundStyle(.black.opacity(0.8))
    }
  }

  private var mainHome: some View {
    VStack(spacing: 8) {
      Button {
        quickLaunchBanner = nil
        speaker.stop()
        Task { await recorder.start(mode: .voiceTurn, botId: session.activeBotId) }
      } label: {
        HStack(spacing: 8) {
          WatchBotFaceBadge(
            name: session.selectedBotName,
            needsYou: session.selectedBot.map { session.showsNeed(for: $0) } ?? false,
            active: session.awaitingReplyBotId != nil || speaker.isSpeaking,
            size: 30
          )
          ViewThatFits(in: .horizontal) {
            talkLabel(title: "Talk to \(session.selectedBotName)", prompt: "Tap to speak")
              .fixedSize(horizontal: true, vertical: true)
            talkLabel(title: session.selectedBotName, prompt: "Talk")
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .multilineTextAlignment(.leading)
          .fixedSize(horizontal: false, vertical: true)
          Image(systemName: "mic.fill")
            .font(.subheadline.weight(.bold))
            .accessibilityHidden(true)
        }
        .foregroundStyle(.black)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 6)
        .padding(.horizontal, 4)
      }
      .buttonStyle(.borderedProminent)
      .tint(.orange)
      .disabled(recorder.isStarting)
      .accessibilityLabel("Talk to \(session.selectedBotName)")

      if speaker.isSpeaking {
        Button {
          speaker.stop()
        } label: {
          Label("Stop Speaking", systemImage: "stop.fill")
            .font(.caption2.weight(.semibold))
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .tint(.orange)
      }

      if let activeBot = session.selectedBot,
         let latestReply = session.turns(for: activeBot.id).last(where: { !$0.isUser }) {
        NavigationLink {
          WatchBotTalkView(bot: activeBot, recorder: recorder, speaker: speaker)
        } label: {
          VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
              Text(activeBot.name)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.orange)
              Spacer()
              Image(systemName: "chevron.right")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(.secondary)
            }
            Text(latestReply.text)
              .font(.caption2)
              .foregroundStyle(.primary)
              .lineLimit(3)
              .multilineTextAlignment(.leading)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(8)
          .background(.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
      }

      if !session.bots.isEmpty {
        VStack(alignment: .leading, spacing: 6) {
          Text("Your bots")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.secondary)
            .padding(.top, 4)
            .accessibilityAddTraits(.isHeader)

          ForEach(session.bots) { bot in
            NavigationLink {
              WatchBotTalkView(bot: bot, recorder: recorder, speaker: speaker)
            } label: {
              HStack(spacing: 8) {
                WatchBotFaceBadge(
                  name: bot.name,
                  needsYou: session.showsNeed(for: bot),
                  active: session.activeBotId == bot.id,
                  size: 26
                )
                VStack(alignment: .leading, spacing: 2) {
                  Text(bot.name)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                  if let line = botRowSubtitle(bot) {
                    Text(line)
                      .font(.caption2)
                      .foregroundStyle(session.showsNeed(for: bot) ? .orange : .secondary)
                      .lineLimit(1)
                  }
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                  .font(.caption2)
                  .foregroundStyle(.secondary)
                  .accessibilityHidden(true)
              }
              .padding(.horizontal, 8)
              .padding(.vertical, 7)
              .background(
                session.activeBotId == bot.id ? Color.white.opacity(0.14) : Color.white.opacity(0.08),
                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
              )
            }
            .buttonStyle(.plain)
            .accessibilityLabel(session.showsNeed(for: bot) ? "\(bot.name), needs you" : bot.name)
          }
        }
      }

      HStack(spacing: 6) {
        TextFieldLink(prompt: Text("Message \(session.selectedBotName)")) {
          Label("Type", systemImage: "keyboard")
            .font(.caption2.weight(.medium))
            .frame(maxWidth: .infinity)
        } onSubmit: { text in
          quickLaunchBanner = nil
          speaker.stop()
          session.sendDictatedMessage(text)
        }
        .buttonStyle(.bordered)
        .accessibilityLabel("Type a message to \(session.selectedBotName)")

        Button {
          quickLaunchBanner = nil
          speaker.stop()
          Task { await recorder.start(mode: .voiceNote, botId: session.activeBotId) }
        } label: {
          Label("Note", systemImage: "waveform")
            .font(.caption2.weight(.medium))
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .disabled(recorder.isStarting)
        .accessibilityLabel("Record voice note for \(session.selectedBotName)")
      }

      statusFooter

      if !session.waitingItems.isEmpty {
        waitingSection
      }
    }
  }

  private func botRowSubtitle(_ bot: WatchBot) -> String? {
    if session.awaitingReplyBotId == bot.id { return "Thinking…" }
    if let last = session.turns(for: bot.id).last?.text, !last.isEmpty { return last }
    if let preview = bot.preview, !preview.isEmpty { return preview }
    if let status = bot.statusLabel, !status.isEmpty { return status }
    return nil
  }

  @ViewBuilder private var statusFooter: some View {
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
      Button(total == 1 ? "Don’t send" : "Don’t send any", role: .destructive) { confirmsDiscard = true }
        .font(.caption2)
        .buttonStyle(.bordered)
        .controlSize(.mini)
        .confirmationDialog(total == 1 ? "Delete this item?" : "Delete \(total) items?", isPresented: $confirmsDiscard, titleVisibility: .visible) {
          Button("Delete", role: .destructive) { session.discardQueued() }
          Button("Keep", role: .cancel) {}
        } message: {
          Text("Messages and recordings that are still on this Watch are deleted and not sent.")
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
  }

  private var waitingSection: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Needs you")
        .font(.caption2.weight(.semibold))
        .foregroundStyle(.secondary)
        .padding(.top, 4)
        .accessibilityAddTraits(.isHeader)
      ForEach(session.waitingItems.prefix(3)) { item in
        VStack(alignment: .leading, spacing: 6) {
          Button {
            quickLaunchBanner = nil
            speaker.stop()
            session.selectBot(id: item.botId)
            Task { await recorder.start(mode: .voiceTurn, botId: item.botId) }
          } label: {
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
          }
          .buttonStyle(.plain)
          .disabled(recorder.isStarting)
          .accessibilityLabel("Speak a reply to \(item.botName): \(item.body)")

          Button("Dismiss on Watch") { session.dismiss(item) }
            .font(.caption2)
            .controlSize(.mini)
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
