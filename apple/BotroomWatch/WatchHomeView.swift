import AVFAudio
import SwiftUI

private struct WatchFeedback: Equatable {
  let enabled: Bool
  let recording: Bool
  let input: String?
  let dismissal: String?
  let reply: String?
  let error: String?

  func cue(after previous: Self) -> SensoryFeedback? {
    guard enabled && previous.enabled else { return nil }
    if error != nil && previous.error != error { return .error }
    if recording != previous.recording { return recording ? .start : .stop }
    if input != nil && previous.input != input { return .selection }
    if dismissal != nil && previous.dismissal != dismissal { return .selection }
    if reply != nil && previous.reply != reply { return .success }
    return nil
  }
}

struct WatchHomeView: View {
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @State private var dismissed: String?
  @State private var replySource: WatchWaitingItem?
  @State private var position = ScrollPosition()
  let recorder: WatchRecorder
  let speaker: WatchSpeaker
  @Binding var quickLaunchBanner: String?
  @State private var confirmsDiscard = false

  private var session: WatchSessionManager { recorder.session }

  private var motion: WatchMotion { WatchMotion(reduced: systemReduced || session.reduceMotion) }
  private var feedback: WatchFeedback {
    WatchFeedback(enabled: session.hapticsEnabled && scenePhase == .active, recording: recorder.startedAt != nil,
                  input: session.lastInputId, dismissal: dismissed, reply: session.replyFeedbackId,
                  error: recorder.errorMessage)
  }

  var body: some View {
    NavigationStack {
      home
        .modifier(RecordingOverlay(recorder: recorder, motion: motion, replySource: replySource?.id, send: finishRecording))
        .navigationTitle("Botroom")
    }
    .onChange(of: recorder.startedAt) { _, date in
      if date == nil { replySource = nil }
    }
    .sensoryFeedback(trigger: feedback) { before, after in after.cue(after: before) }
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

  private func start(_ mode: WatchRecordingKind, reply: WatchWaitingItem? = nil) {
    let botId = reply?.botId ?? session.activeBotId
    Task {
      guard !recorder.busy else { return }
      quickLaunchBanner = nil
      speaker.stop()
      replySource = reply
      await recorder.start(mode: mode, botId: botId)
      if recorder.startedAt == nil { replySource = nil }
    }
  }

  private func finishRecording() {
    let note = recorder.activeMode == .voiceNote
    recorder.stop()
    guard recorder.errorMessage == nil else { return }
    if let replySource { session.selectBot(id: replySource.botId) }
    if note || replySource != nil { revealStatus() }
  }

  private func revealStatus() {
    withAnimation(motion.reduced ? nil : motion.response) {
      position.scrollTo(id: "delivery", anchor: .center)
    }
  }

  private var home: some View {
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

        mainHome
      }
      .padding(.horizontal, 6)
    }
    .scrollPosition($position)
  }

  private var activeReplyStatus: String? {
    guard let id = session.activeBotId, session.awaitingReplyBotId == id else { return nil }
    return session.delivery(to: id)?.rawValue
  }

  private func talkLabel(title: String, prompt: String) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(title).font(.headline).lineLimit(2)
      Text(speaker.isSpeaking ? "Speaking" : activeReplyStatus ?? prompt)
        .font(.caption2)
        .contentTransition(.opacity)
        .foregroundStyle(.black.opacity(0.8))
    }
  }

  private var mainHome: some View {
    let starting = recorder.activeMode == .voiceTurn && replySource == nil
    return VStack(spacing: 8) {
      Button {
        start(.voiceTurn)
      } label: {
        HStack(spacing: 8) {
          WatchBotFaceBadge(
            name: session.selectedBotName,
            needsYou: session.selectedBot.map { session.showsNeed(for: $0) } ?? false,
            active: activeReplyStatus != nil || speaker.isSpeaking,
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
          Image(systemName: starting ? "ellipsis" : "mic.fill")
            .contentTransition(.opacity)
            .font(.subheadline.weight(.bold))
            .frame(width: 20)
            .accessibilityHidden(true)
        }
        .foregroundStyle(.black)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 6)
        .padding(.horizontal, 4)
      }
      .buttonStyle(.borderedProminent)
      .tint(.orange)
      .disabled(recorder.busy)
      .animation(motion.response, value: activeReplyStatus)
      .animation(motion.response, value: recorder.busy)
      .anchorPreference(key: WatchRecordingSource.self, value: .bounds) { ["talk": $0] }
      .accessibilityLabel("Talk to \(session.selectedBotName)")
      .accessibilityValue(starting ? "Starting…" : "")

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
        .transition(motion.fromControl)
      }

      if let activeBot = session.selectedBot,
         let latestReply = session.turns(for: activeBot.id).last(where: { !$0.isUser }) {
        NavigationLink {
          WatchBotTalkView(bot: activeBot, recorder: recorder, speaker: speaker, initialTurn: latestReply.id)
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
          if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { revealStatus() }
        }
        .buttonStyle(.bordered)
        .accessibilityLabel("Type a message to \(session.selectedBotName)")

        Button {
          start(.voiceNote)
        } label: {
          Label("Note", systemImage: recorder.activeMode == .voiceNote ? "ellipsis" : "waveform")
            .contentTransition(.opacity)
            .font(.caption2.weight(.medium))
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .disabled(recorder.busy)
        .animation(motion.response, value: recorder.busy)
        .anchorPreference(key: WatchRecordingSource.self, value: .bounds) { ["note": $0] }
        .accessibilityLabel("Record voice note for \(session.selectedBotName)")
      }

      VStack(spacing: 8) { statusFooter }
        .id("delivery")

      if !session.waitingItems.isEmpty {
        waitingSection.transition(motion.fromControl)
      }
    }
    .animation(motion.response, value: speaker.isSpeaking)
    .animation(motion.response, value: session.pendingMessages.count + session.pendingCount)
  }

  private func botRowSubtitle(_ bot: WatchBot) -> String? {
    if let delivery = session.delivery(to: bot.id), delivery != .received { return delivery.rawValue }
    if let last = session.turns(for: bot.id).last?.text, !last.isEmpty { return last }
    if let preview = bot.preview, !preview.isEmpty { return preview }
    if let status = bot.statusLabel, !status.isEmpty { return status }
    return nil
  }

  @ViewBuilder private var statusFooter: some View {
    if !session.pendingMessages.isEmpty || session.pendingCount > 0 {
      let total = session.pendingMessages.count + session.pendingCount
      if session.transferring {
        HStack(spacing: 6) {
          if !motion.reduced { ProgressView() }
          Text(total == 1 ? "Sending 1 item…" : "Sending \(total) items…")
            .font(.caption2)
            .foregroundStyle(.secondary)
        }
      } else {
        Label(
          total == 1 ? "Queued on Watch" : "\(total) queued on Watch",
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
        .disabled(session.awaitingAcknowledgement)
        .confirmationDialog(total == 1 ? "Delete this item?" : "Delete \(total) items?", isPresented: $confirmsDiscard, titleVisibility: .visible) {
          Button("Delete", role: .destructive) { session.discardQueued() }
          Button("Keep", role: .cancel) {}
        } message: {
          Text("Messages and recordings that are still on this Watch are deleted and not sent.")
        }
    } else if let sent = session.lastSentAt {
      Text("Received on iPhone \(sent, style: .relative) ago")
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
            start(.voiceTurn, reply: item)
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
                Image(systemName: recorder.busy && replySource?.id == item.id ? "ellipsis" : "mic.fill")
                  .contentTransition(.opacity)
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
          .disabled(recorder.busy)
          .animation(motion.response, value: recorder.busy)
          .anchorPreference(key: WatchRecordingSource.self, value: .bounds) { [item.id: $0] }
          .accessibilityLabel("Speak a reply to \(item.botName): \(item.body)")

          Button("Dismiss on Watch") {
            dismissed = item.id
            withAnimation(motion.response) { session.dismiss(item) }
          }
          .font(.caption2)
          .controlSize(.small)
          VStack(spacing: 5) {
            ForEach(["Yes", "Approved", "Later"], id: \.self) { reply in
              Button(reply) {
                session.selectBot(id: item.botId)
                session.sendDictatedMessage(reply, toBotId: item.botId)
                revealStatus()
              }
              .font(.caption2.weight(.medium))
              .buttonStyle(.bordered)
              .controlSize(.small)
              .accessibilityLabel("Send \(reply) to \(item.botName)")
            }
          }
        }
        .padding(8)
        .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .transition(motion.fromControl)
      }
    }
  }
}
