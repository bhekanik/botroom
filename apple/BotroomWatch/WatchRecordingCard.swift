import SwiftUI

struct WatchRecordingSource: PreferenceKey {
  static var defaultValue: [String: Anchor<CGRect>] { [:] }

  static func reduce(value: inout [String: Anchor<CGRect>], nextValue: () -> [String: Anchor<CGRect>]) {
    value.merge(nextValue()) { _, next in next }
  }
}

private struct RecordingReveal: ViewModifier, Animatable {
  let source: CGRect
  let screen: CGRect
  var progress: CGFloat

  nonisolated var animatableData: CGFloat {
    get { progress }
    set { progress = newValue }
  }

  func body(content: Content) -> some View {
    if source == screen {
      content.background(.black).opacity(progress)
    } else {
      let remaining = 1 - progress
      let cover = max(0, 1 - progress * 1.8)
      let dx = source.midX - screen.midX
      let dy = source.midY - screen.midY
      content
        .scaleEffect(1 - 0.14 * remaining)
        .offset(x: dx * remaining * 0.4, y: dy * remaining * 0.4)
        .opacity(max(0, (progress - 0.24) / 0.76))
        .background {
          RoundedRectangle(cornerRadius: 18 * cover, style: .continuous)
            .fill(.black)
            .frame(width: screen.width + (source.width - screen.width) * cover,
                   height: screen.height + (source.height - screen.height) * cover)
            .offset(x: dx * cover, y: dy * cover)
            .opacity(min(1, progress * 2.3))
        }
    }
  }
}

struct RecordingOverlay: ViewModifier {
  private struct Take {
    let startedAt: Date
    let voiceTurn: Bool
    let source: String
  }

  let recorder: WatchRecorder
  let motion: WatchMotion
  var replySource: String?
  var send: (() -> Void)?
  @State private var take: Take?
  @State private var visible = false
  @State private var displayedError: String?
  @State private var showingError = false

  private var response: Animation { .easeInOut(duration: motion.reduced ? 0.08 : 0.22) }

  func body(content: Content) -> some View {
    let error = recorder.errorMessage ?? recorder.session.transferError
    content
      .safeAreaInset(edge: .bottom, spacing: 0) {
        Color.clear.frame(height: displayedError == nil ? 0 : WatchErrorButton.height)
          .allowsHitTesting(false)
      }
      .overlay(alignment: .bottom) {
        if let displayedError {
          WatchErrorButton(message: displayedError, reduced: motion.reduced, progress: showingError ? 1 : 0) {
            recorder.dismissError()
          }
            .allowsHitTesting(showingError)
            .accessibilityHidden(!showingError)
            .onAppear { withAnimation(motion.response) { showingError = true } }
        }
      }
      .onChange(of: error, initial: true) { _, message in
        if let message {
          if displayedError != nil { withAnimation(motion.response) { showingError = true } }
          displayedError = message
        } else if displayedError != nil {
          withAnimation(.easeIn(duration: motion.reduced ? 0.08 : 0.16), completionCriteria: .removed) {
            showingError = false
          } completion: {
            if !showingError { displayedError = nil }
          }
        }
      }
      .opacity(visible ? 0 : 1)
      .allowsHitTesting(take == nil)
      .accessibilityHidden(take != nil)
      .overlayPreferenceValue(WatchRecordingSource.self) { sources in
        GeometryReader { proxy in
          if let take {
            let screen = CGRect(origin: .zero, size: proxy.size)
            let origin = sources[take.source].map { proxy[$0] } ?? screen
            let source = motion.reduced || !origin.intersects(screen) ? screen : origin
            ScrollView {
              WatchRecordingCard(recorder: recorder, startedAt: take.startedAt, voiceTurn: take.voiceTurn, motion: motion, send: send)
                .padding(.horizontal, 6)
            }
            .scrollIndicators(.hidden)
            .modifier(RecordingReveal(source: source, screen: screen, progress: visible ? 1 : 0))
            .allowsHitTesting(visible)
            .onAppear { withAnimation(response) { visible = true } }
          }
        }
      }
      .onChange(of: recorder.startedAt, initial: true) { _, date in
        if let date {
          let voiceTurn = recorder.activeMode == .voiceTurn
          let source = voiceTurn ? replySource ?? "talk" : "note"
          if take != nil { withAnimation(response) { visible = true } }
          take = Take(startedAt: date, voiceTurn: voiceTurn, source: source)
        } else if take != nil {
          withAnimation(response, completionCriteria: .removed) {
            visible = false
          } completion: {
            if recorder.startedAt == nil { take = nil }
          }
        }
      }
  }
}

struct WatchMotion {
  private struct ArrivalOpacity: ViewModifier {
    let opacity: Double

    func body(content: Content) -> some View {
      content.opacity(opacity)
    }
  }

  let reduced: Bool

  var response: Animation { .easeOut(duration: reduced ? 0.08 : 0.18) }
  var fromControl: AnyTransition {
    reduced ? .opacity : .offset(y: 6).combined(with: .opacity)
  }
  var message: AnyTransition {
    if reduced {
      return AnyTransition.modifier(
        active: ArrivalOpacity(opacity: 0.55), identity: ArrivalOpacity(opacity: 1)
      ).animation(response)
    }
    return .offset(y: 76).combined(with: .opacity)
  }
}

private struct WatchRecordingCard: View {
  let recorder: WatchRecorder
  let startedAt: Date
  let voiceTurn: Bool
  let motion: WatchMotion
  var send: (() -> Void)?
  @State private var level: Float = 0

  private var accent: Color { voiceTurn ? .orange : .red }

  var body: some View {
    VStack(spacing: 8) {
      HStack(spacing: 6) {
        Image(systemName: voiceTurn ? "mic.fill" : "waveform")
          .foregroundStyle(accent)
          .accessibilityHidden(true)
        Text(voiceTurn ? "Listening" : "Recording")
          .font(.caption.weight(.semibold))
          .foregroundStyle(accent)
      }
      Text(startedAt, style: .timer)
        .font(.system(.title2, design: .rounded).monospacedDigit().weight(.semibold))
      ProgressView(value: Double(level), total: 1)
        .tint(accent)
        .padding(.horizontal, 8)
        .animation(motion.reduced ? nil : .linear(duration: 0.12), value: level)
        .accessibilityHidden(true)
      HStack(spacing: 6) {
        Button(role: .cancel) {
          recorder.discard()
        } label: {
          Image(systemName: "xmark")
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.circle)
        .accessibilityLabel(voiceTurn ? "Cancel" : "Discard")
        Button {
          (send ?? recorder.stop)()
        } label: {
          Label("Send", systemImage: "arrow.up")
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .tint(accent)
        .accessibilityLabel(voiceTurn ? "Send" : "Stop and send")
      }
    }
    .task {
      while !Task.isCancelled && recorder.startedAt != nil {
        level = recorder.currentLevel()
        try? await Task.sleep(for: .milliseconds(120))
      }
    }
  }
}
