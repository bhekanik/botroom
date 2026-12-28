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
  private struct ChatEnd: Equatable {
    let turn: String?
    let showsDelivery: Bool

    var destination: String? { showsDelivery ? "delivery" : turn }
  }

  let bot: WatchBot
  let recorder: WatchRecorder
  let speaker: WatchSpeaker
  var initialTurn: String?
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @State private var reading: String?
  @State private var heldTurns: [WatchTurn]?
  @State private var scrolling = false
  @State private var callStatus: String?

  private static let rowSpacing: CGFloat = 10
  private var rowBackground: some View { Color.black.padding(.vertical, -Self.rowSpacing / 2) }
  private var motion: WatchMotion { WatchMotion(reduced: systemReduced || session.reduceMotion) }
  private var session: WatchSessionManager { recorder.session }
  private var latest: [WatchTurn] { session.turns(for: bot.id) }
  private var turns: [WatchTurn] { latest.isEmpty ? [] : heldTurns ?? latest }
  private var delivery: WatchDelivery? { session.delivery(to: bot.id) }
  private var isAwaiting: Bool { delivery != nil && delivery != .received }
  private var end: ChatEnd { ChatEnd(turn: latest.last?.id, showsDelivery: delivery != nil) }
  private var newBelow: String? {
    guard let heldTurns, heldTurns.last?.id != end.turn else { return nil }
    return end.turn
  }

  var body: some View {
    let lastVisibleTurn = turns.last?.id
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: Self.rowSpacing) {
          HStack(spacing: 8) {
            WatchBotFaceBadge(name: bot.name, needsYou: bot.needsYou, active: isAwaiting || speaker.isSpeaking, size: 32)
            VStack(alignment: .leading, spacing: 1) {
              Text(bot.name)
                .font(.headline)
                .lineLimit(1)
              ZStack(alignment: .topLeading) {
                Text(statusSubtitle)
                  .contentTransition(.opacity)
                  .opacity(speaker.isSpeaking ? 0 : 1)
                  .accessibilityHidden(speaker.isSpeaking)
                Text("Speaking")
                  .opacity(speaker.isSpeaking ? 1 : 0)
                  .accessibilityHidden(!speaker.isSpeaking)
              }
              .font(.caption2)
              .foregroundStyle(isAwaiting ? .orange : .secondary)
              .lineLimit(2)
            }
            Spacer(minLength: 4)
            Button {
              speaker.autoSpeak.toggle()
            } label: {
              Image(systemName: speaker.autoSpeak ? "speaker.wave.2.fill" : "speaker.slash.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(speaker.autoSpeak ? .orange : .secondary)
                .frame(width: 32, height: 32)
                .contentTransition(motion.reduced ? .opacity : .symbolEffect(.replace))
                .background(.white.opacity(0.12), in: Circle())
            }
            .buttonStyle(.plain)
            .animation(motion.response, value: speaker.autoSpeak)
            .accessibilityLabel(speaker.autoSpeak ? "Mute voice replies" : "Read replies aloud")
          }
          .padding(.bottom, 2)
          .animation(motion.response, value: speaker.isSpeaking)

          if turns.isEmpty, let preview = bot.preview, !preview.isEmpty {
            readingButton(preview, id: "preview-\(bot.id)", preview: true)
              .transition(motion.fromControl)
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
                  readingButton(turn.text, id: turn.id)
                    .padding(.vertical, -7)
                    .padding(.trailing, -7)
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
            .background(rowBackground)
            .zIndex(turn.id == lastVisibleTurn ? -1 : 0)
            .transition(motion.message)
            .id(turn.id)
          }

          if let delivery {
            HStack(spacing: 6) {
              if delivery == .queued {
                Image(systemName: "iphone.slash").foregroundStyle(.orange)
              } else if delivery == .received {
                Image(systemName: "checkmark").foregroundStyle(.green)
              } else if !motion.reduced {
                ProgressView().controlSize(.mini)
              }
              Text(delivery.rawValue)
                .contentTransition(.opacity)
            }
            .font(.caption2)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(rowBackground)
            .transition(motion.fromControl)
            .id("delivery")
          }

          VStack(spacing: 6) {
            Button {
              speaker.stop()
              session.selectBot(id: bot.id)
              Task { await recorder.start(mode: .voiceTurn, botId: bot.id) }
            } label: {
              HStack(spacing: 6) {
                Image(systemName: recorder.activeMode == .voiceTurn ? "ellipsis" : "mic.fill")
                  .contentTransition(.opacity)
                  .font(.subheadline.weight(.semibold))
                  .frame(width: 20)
                Text("Talk")
                  .font(.headline)
              }
              .foregroundStyle(.black)
              .frame(maxWidth: .infinity)
              .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .tint(.orange)
            .disabled(recorder.busy)
            .animation(motion.response, value: recorder.busy)
            .anchorPreference(key: WatchRecordingSource.self, value: .bounds) { ["talk": $0] }
            .accessibilityLabel("Talk to \(bot.name)")
            .accessibilityValue(recorder.activeMode == .voiceTurn ? "Starting…" : "")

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
                Image(systemName: recorder.activeMode == .voiceNote ? "ellipsis" : "waveform")
                  .contentTransition(.opacity)
                  .font(.caption2.weight(.medium))
                  .frame(maxWidth: .infinity)
              }
              .buttonStyle(.bordered)
              .disabled(recorder.busy)
              .animation(motion.response, value: recorder.busy)
              .anchorPreference(key: WatchRecordingSource.self, value: .bounds) { ["note": $0] }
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
          }
          .padding(.top, 4)
          .background(rowBackground)
        }
        .padding(.horizontal, 4)
        .scrollTargetLayout()
        .animation(motion.reduced ? nil : motion.response, value: end)
        .animation(motion.response, value: delivery)
        .animation(motion.response, value: callStatus)
      }
      .scrollPosition(id: $reading, anchor: .top)
      .onAppear {
        session.selectBot(id: bot.id)
        if reading == nil { reading = initialTurn ?? end.destination }
      }
      .onScrollPhaseChange { _, phase, context in
        if phase == .tracking || phase == .interacting {
          scrolling = true
          if heldTurns == nil { heldTurns = latest }
        } else if phase == .idle, scrolling {
          scrolling = false
          let geometry = context.geometry
          let nearEnd = geometry.contentSize.height - geometry.visibleRect.maxY < geometry.containerSize.height * 0.8
          if nearEnd || reading == turns.last?.id {
            if let target = newBelow {
              move(to: target, in: proxy)
            } else {
              heldTurns = nil
            }
          }
        }
      }
      .onChange(of: end) { previous, current in
        if let turn = current.turn, turn != previous.turn {
          if heldTurns == nil { move(to: turn, in: proxy) }
        } else if current.showsDelivery && !previous.showsDelivery {
          move(to: "delivery", in: proxy)
        } else if current.turn == nil {
          heldTurns = nil
        }
      }
      .overlay(alignment: .bottomTrailing) {
        if let target = newBelow {
          Button { move(to: target, in: proxy) } label: {
            Image(systemName: "arrow.down")
              .font(.body.weight(.semibold))
              .foregroundStyle(.black)
              .frame(width: 36, height: 36)
              .background(.orange, in: Circle())
              .contentShape(Circle())
          }
          .buttonStyle(.plain)
          .padding(.trailing, 6)
          .padding(.bottom, 4)
          .accessibilityLabel("Jump to latest")
          .transition(motion.fromControl)
        }
      }
      .animation(motion.response, value: newBelow)
    }
    .modifier(RecordingOverlay(recorder: recorder, motion: motion))
    .navigationTitle(bot.name)
    .navigationBarTitleDisplayMode(.inline)
  }

  private func readingButton(_ text: String, id: String, preview: Bool = false) -> some View {
    let playing = speaker.speakingTurnId == id
    let action = playing ? "Stop reading" : "Read reply aloud"
    let icon = Image(systemName: playing ? "stop.circle.fill" : "play.circle.fill")
      .font(.body)
      .foregroundStyle(.orange)
      .contentTransition(motion.reduced ? .opacity : .symbolEffect(.replace))
      .animation(motion.response, value: playing)
    return Button {
      if playing { speaker.stop() }
      else { speaker.speak(text, turnId: id) }
    } label: {
      if preview {
        VStack(alignment: .leading, spacing: 4) {
          HStack {
            Text(bot.name)
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.secondary)
            Spacer()
            icon
          }
          Text(text)
            .font(.caption)
            .foregroundStyle(.primary)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(9)
        .background(.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .contentShape(Rectangle())
      } else {
        icon.frame(width: 32, height: 32).contentShape(Rectangle())
      }
    }
    .buttonStyle(.plain)
    .disabled(recorder.busy)
    .accessibilityLabel(preview ? "\(action), \(bot.name). \(text)" : action)
  }

  private func move(to target: String, in proxy: ScrollViewProxy) {
    let resuming = newBelow != nil
    withAnimation(motion.reduced ? nil : motion.response) {
      heldTurns = nil
      if resuming && target != "delivery" {
        reading = target
      } else {
        proxy.scrollTo(target, anchor: .top)
      }
    }
  }

  private var statusSubtitle: String {
    if isAwaiting, let delivery { return delivery.rawValue }
    if let label = bot.statusLabel, !label.isEmpty { return label }
    if bot.needsYou { return "Needs you" }
    return session.isPhoneReachable ? "Ready" : "iPhone offline"
  }
}
