import BotroomCore
import SwiftUI

struct FollowsDeviceTimezone: ViewModifier {
  let room: RoomStore?

  func body(content: Content) -> some View {
    content
      .onChange(of: room?.isStreaming == true, initial: true) { _, streaming in if streaming { follow() } }
      .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange).receive(on: RunLoop.main)) { _ in follow() }
  }

  private func follow() {
    guard let settings = room?.timezonePreference else { return }
    Task { await settings.followDevice() }
  }
}
