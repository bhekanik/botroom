import BotroomCore
import BotroomDesign
import SwiftUI

struct MarkAllReadButton: View {
  let room: RoomStore

  var body: some View {
    Button { Task { await room.attention.markAllRead(groups: room.groups.summaries) } } label: {
      Label(Copy.markAllRead, systemImage: "checkmark.circle")
    }
    .disabled(room.connection != .live || room.attention.marking || !room.attention.canMarkAllRead(groups: room.groups.summaries))
    .accessibilityIdentifier("roster.markAllRead")
  }
}

extension View {
  func markAllReadFailure(_ room: RoomStore) -> some View {
    alert(Copy.markAllReadFailed, isPresented: Binding(get: { room.attention.markFailed }, set: { if !$0 { room.attention.clearMarkFailure() } })) {
      Button(Copy.tryAgain) { Task { await room.attention.markAllRead(groups: room.groups.summaries) } }
      Button(Copy.cancel, role: .cancel) {}
    }
  }
}
