import BotroomCore
import BotroomDesign
import SwiftUI

struct DoctorLineState: Equatable {
  let messageId: String
  let line: String
  let skippable: Bool
  let pending: Bool
  let problem: String?
}

struct DoctorLineAccess: Equatable {
  let state: DoctorLineState
  let skip: @MainActor () -> Void

  static func == (a: Self, b: Self) -> Bool { a.state == b.state }

  @MainActor static func make(room: RoomStore, botId: String, latestFailure: String?) -> DoctorLineAccess? {
    guard let latestFailure, let context = room.conversationContext(forBot: botId), let chatId = context.chatId,
          let doctor = context.doctor, let line = doctor.line(zone: room.timeZone?.identifier) else { return nil }
    let skip = room.services.doctor.skips[chatId] ?? DoctorSkipState()
    return DoctorLineAccess(state: DoctorLineState(messageId: latestFailure, line: line, skippable: doctor.skippable, pending: skip.pending, problem: skip.problem)) {
      Task { await room.skipDoctorRetry(botId: botId) }
    }
  }
}

struct DoctorLineView: View {
  let access: DoctorLineAccess

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { words; if access.state.skippable { Text("·").accessibilityHidden(true); skip } }
        VStack(alignment: .leading, spacing: 2) { words; if access.state.skippable { skip } }
      }
      if let problem = access.state.problem {
        Text(problem).font(Typography.caption).foregroundStyle(Palette.destructive)
          .accessibilityIdentifier("conversation.doctor.problem")
      }
    }
    .font(Typography.caption)
    .foregroundStyle(Palette.muted)
    .frame(maxWidth: .infinity, alignment: .leading)
    .onChange(of: access.state.problem) { _, problem in
      if let problem { AccessibilityNotification.Announcement(problem).post() }
    }
  }

  private var words: some View {
    Text(access.state.line).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("conversation.doctor")
  }

  private var skip: some View {
    Button("Don’t retry") { access.skip() }
      .buttonStyle(.plain)
      .foregroundStyle(Palette.foreground)
      .disabled(access.state.pending)
      .opacity(access.state.pending ? 0.5 : 1)
      #if os(iOS)
      .frame(minHeight: 44)
      #endif
      .contentShape(Rectangle())
      .accessibilityIdentifier("conversation.doctor.skip")
  }
}
