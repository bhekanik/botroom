import SwiftUI

struct WatchBotFaceBadge: View {
  let name: String
  let needsYou: Bool
  let active: Bool
  var size: CGFloat = 28

  private var accent: Color {
    let palette: [Color] = [
      Color(red: 0.42, green: 0.49, blue: 0.96),
      Color(red: 0.93, green: 0.54, blue: 0.24),
      Color(red: 0.24, green: 0.72, blue: 0.56),
      Color(red: 0.87, green: 0.36, blue: 0.51),
      Color(red: 0.62, green: 0.44, blue: 0.91),
      Color(red: 0.24, green: 0.62, blue: 0.92),
    ]
    var hash: UInt64 = 5381
    for byte in name.utf8 {
      hash = ((hash << 5) &+ hash) &+ UInt64(byte)
    }
    return palette[Int(hash % UInt64(palette.count))]
  }

  var body: some View {
    ZStack {
      RoundedRectangle(cornerRadius: size * 0.36, style: .continuous)
        .fill(accent.gradient)
        .frame(width: size, height: size * 0.92)
        .overlay(
          RoundedRectangle(cornerRadius: size * 0.36, style: .continuous)
            .strokeBorder(.white.opacity(active ? 0.5 : 0.18), lineWidth: active ? 1.5 : 1)
        )
      HStack(spacing: size * 0.16) {
        Capsule()
          .fill(Color.black.opacity(0.82))
          .frame(width: max(2.5, size * 0.12), height: max(4, size * 0.24))
        Capsule()
          .fill(Color.black.opacity(0.82))
          .frame(width: max(2.5, size * 0.12), height: max(4, size * 0.24))
      }
      .offset(y: -size * 0.03)
    }
    .overlay(alignment: .topTrailing) {
      if needsYou {
        Circle()
          .fill(.orange)
          .frame(width: max(7, size * 0.26), height: max(7, size * 0.26))
          .overlay(Circle().stroke(.black, lineWidth: 1.2))
          .offset(x: 2, y: -2)
      }
    }
    .accessibilityHidden(true)
  }
}

struct WatchBotTalkView: View {
  let bot: WatchBot
  let recorder: WatchRecorder
  let speaker: WatchSpeaker
  @State private var callStatus: String?

  private var session: WatchSessionManager { recorder.session }
  private var turns: [WatchTurn] { session.turns(for: bot.id) }
  private var isAwaiting: Bool { session.awaitingReplyBotId == bot.id }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          HStack(spacing: 8) {
            WatchBotFaceBadge(name: bot.name, needsYou: bot.needsYou, active: isAwaiting || speaker.isSpeaking, size: 32)
            VStack(alignment: .leading, spacing: 1) {
              Text(bot.name)
                .font(.headline)
                .lineLimit(1)
              Text(statusSubtitle)
                .font(.caption2)
                .foregroundStyle(isAwaiting ? .orange : .secondary)
                .lineLimit(1)
            }
            Spacer(minLength: 4)
            Button {
              speaker.autoSpeak.toggle()
            } label: {
              Image(systemName: speaker.autoSpeak ? "speaker.wave.2.fill" : "speaker.slash.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(speaker.autoSpeak ? .orange : .secondary)
                .frame(width: 28, height: 28)
                .background(.white.opacity(0.12), in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(speaker.autoSpeak ? "Mute voice replies" : "Read replies aloud")
          }
          .padding(.bottom, 2)

          if turns.isEmpty, let preview = bot.preview, !preview.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
              Text(bot.name)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
              Text(preview)
                .font(.caption)
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(9)
            .background(.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .onTapGesture {
              if speaker.isSpeaking {
                speaker.stop()
              } else {
                speaker.speak(preview, turnId: "preview-\(bot.id)")
              }
            }
          } else if turns.isEmpty {
            Text("Tap Talk to speak with \(bot.name). Replies appear and speak right on your wrist.")
              .font(.caption2)
              .foregroundStyle(.secondary)
              .padding(.vertical, 6)
          }

          ForEach(turns) { turn in
            VStack(alignment: .leading, spacing: 3) {
              HStack(spacing: 4) {
                Text(turn.isUser ? "You" : bot.name)
                  .font(.caption2.weight(.semibold))
                  .foregroundStyle(turn.isUser ? .orange : .secondary)
                Spacer()
                if !turn.isUser {
                  Button {
                    if speaker.isSpeaking && speaker.speakingTurnId == turn.id {
                      speaker.stop()
                    } else {
                      speaker.speak(turn.text, turnId: turn.id)
                    }
                  } label: {
                    Image(systemName: speaker.isSpeaking && speaker.speakingTurnId == turn.id ? "stop.circle.fill" : "play.circle.fill")
                      .font(.caption)
                      .foregroundStyle(.orange)
                  }
                  .buttonStyle(.plain)
                  .accessibilityLabel(speaker.isSpeaking && speaker.speakingTurnId == turn.id ? "Stop reading" : "Read reply aloud")
                }
              }
              Text(turn.text)
                .font(.caption)
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(9)
            .background(
              turn.isUser ? Color.orange.opacity(0.22) : Color.white.opacity(0.1),
              in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .id(turn.id)
          }

          if isAwaiting {
            HStack(spacing: 6) {
              ProgressView()
                .controlSize(.mini)
              Text("\(bot.name) is thinking…")
                .font(.caption2)
                .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 4)
            .id("thinking")
          }

          if let startedAt = recorder.startedAt {
            WatchRecordingCard(recorder: recorder, startedAt: startedAt)
              .padding(.top, 4)
              .id("composer")
          } else {
            VStack(spacing: 6) {
              Button {
                speaker.stop()
                session.selectBot(id: bot.id)
                Task { await recorder.start(mode: .voiceTurn, botId: bot.id) }
              } label: {
                HStack(spacing: 6) {
                  Image(systemName: "mic.fill")
                    .font(.subheadline.weight(.semibold))
                  Text("Talk")
                    .font(.headline)
                }
                .foregroundStyle(.black)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
              }
              .buttonStyle(.borderedProminent)
              .tint(.orange)
              .disabled(recorder.isStarting)
              .accessibilityLabel("Talk to \(bot.name)")

              HStack(spacing: 6) {
                TextFieldLink(prompt: Text("Message \(bot.name)")) {
                  Image(systemName: "keyboard")
                    .font(.caption2.weight(.medium))
                    .frame(maxWidth: .infinity)
                } onSubmit: { text in
                  speaker.stop()
                  session.selectBot(id: bot.id)
                  session.sendDictatedMessage(text, toBotId: bot.id)
                }
                .buttonStyle(.bordered)
                .accessibilityLabel("Type to \(bot.name)")

                Button {
                  speaker.stop()
                  session.selectBot(id: bot.id)
                  Task { await recorder.start(mode: .voiceNote, botId: bot.id) }
                } label: {
                  Image(systemName: "waveform")
                    .font(.caption2.weight(.medium))
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .disabled(recorder.isStarting)
                .accessibilityLabel("Record voice note for \(bot.name)")

                Button {
                  speaker.stop()
                  callStatus = "Starting call on iPhone…"
                  session.requestPhoneCall(botId: bot.id) { ok in
                    callStatus = ok ? "Call started on iPhone" : "Open Botroom on iPhone"
                  }
                } label: {
                  Image(systemName: "phone.fill")
                    .font(.caption2.weight(.medium))
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .tint(.green)
                .accessibilityLabel("Call \(bot.name) on iPhone")
              }

              if let callStatus {
                Text(callStatus)
                  .font(.caption2)
                  .foregroundStyle(.secondary)
                  .multilineTextAlignment(.center)
                  .frame(maxWidth: .infinity)
              }

              if let error = recorder.errorMessage ?? session.transferError {
                Text(error)
                  .font(.caption2)
                  .foregroundStyle(.orange)
                  .multilineTextAlignment(.center)
                  .frame(maxWidth: .infinity)
              }
            }
            .padding(.top, 4)
            .id("composer")
          }
        }
        .padding(.horizontal, 4)
      }
      .onAppear {
        session.selectBot(id: bot.id)
      }
      .onChange(of: turns.count) { _, _ in
        if let last = turns.last {
          withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
        }
      }
      .onChange(of: isAwaiting) { _, waiting in
        if waiting {
          withAnimation { proxy.scrollTo("thinking", anchor: .bottom) }
        }
      }
      .onChange(of: recorder.startedAt != nil) { _, recording in
        if recording {
          withAnimation { proxy.scrollTo("composer", anchor: .bottom) }
        }
      }
    }
    .navigationTitle(bot.name)
    .navigationBarTitleDisplayMode(.inline)
  }

  private var statusSubtitle: String {
    if speaker.isSpeaking { return "Speaking" }
    if isAwaiting { return "Thinking…" }
    if let label = bot.statusLabel, !label.isEmpty { return label }
    if bot.needsYou { return "Needs you" }
    return session.isPhoneReachable ? "Ready" : "iPhone offline"
  }
}
