import BotroomCore
import BotroomDesign
import SwiftUI

struct CallTranscriptTarget: Identifiable, Equatable {
  let id: String
  let botName: String
}

struct CallTranscriptSheet: View {
  private enum Phase {
    case loading
    case failed
    case loaded(CallDetail)
  }

  let target: CallTranscriptTarget
  let room: RoomStore
  @State private var phase = Phase.loading
  @State private var attempt = 0
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        content
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(16)
      }
      .background(Palette.background)
      .navigationTitle("Call transcript")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(Copy.done) { dismiss() }.accessibilityIdentifier("call.transcript.close")
        }
      }
      .task(id: attempt) { await load() }
    }
    .profileSheetSize()
  }

  @ViewBuilder private var content: some View {
    switch phase {
    case .loading:
      HStack(spacing: 8) {
        ProgressView()
        Text("Loading call transcript…")
          .font(Typography.meta)
          .foregroundStyle(Palette.muted)
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("call.transcript.loading")
    case .failed:
      ProfileFailure(words: "Couldn’t load the call transcript.", identifier: "call.transcript.problem") { attempt += 1 }
    case .loaded(let detail) where detail.turns.isEmpty:
      ProfileEmpty(words: "No saved transcript was recorded for this call.", identifier: "call.transcript.empty")
    case .loaded(let detail):
      LazyVStack(alignment: .leading, spacing: 14) {
        Text(summary(detail))
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .monospacedDigit()
        ForEach(detail.turns) { turn in
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
              Text(turn.isPerson ? "You" : target.botName)
                .font(Typography.meta.weight(.semibold))
                .foregroundStyle(Palette.foreground)
              if let at = turn.at {
                Text(at.formatted(date: .omitted, time: .standard))
                  .font(Typography.caption)
                  .foregroundStyle(Palette.muted)
                  .monospacedDigit()
              }
            }
            Text(turn.text)
              .font(Typography.meta)
              .foregroundStyle(Palette.foreground)
              .fixedSize(horizontal: false, vertical: true)
              .textSelection(.enabled)
          }
          .accessibilityElement(children: .combine)
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("call.transcript.turns")
    }
  }

  private func summary(_ detail: CallDetail) -> String {
    let turns = detail.turns.count == 1 ? "1 turn" : "\(detail.turns.count) turns"
    guard let seconds = detail.durationSeconds, seconds > 0 else { return turns }
    let duration = seconds >= 60 ? "\(seconds / 60)m \(seconds % 60)s" : "\(seconds)s"
    return "\(turns) · \(duration)"
  }

  private func load() async {
    phase = .loading
    let detail = await room.readCallDetail(callId: target.id)
    guard !Task.isCancelled else { return }
    phase = detail.map(Phase.loaded) ?? .failed
  }
}
