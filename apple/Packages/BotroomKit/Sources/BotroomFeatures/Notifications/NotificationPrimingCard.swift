import BotroomCore
import BotroomDesign
import SwiftUI

public struct NotificationPrimingCard: View {
  let notifications: NotificationCoordinator

  public init(notifications: NotificationCoordinator) { self.notifications = notifications }

  public var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(Copy.primingLine).font(Typography.body)
      HStack(spacing: 12) {
        Spacer()
        Button(Copy.later) { notifications.primingLater() }
          .buttonStyle(.plain)
          .foregroundStyle(Palette.muted)
        Button(Copy.turnOn) { Task { await notifications.requestPermission() } }
          .buttonStyle(.borderedProminent)
          .tint(Palette.primary)
          .foregroundStyle(Palette.primaryForeground)
      }
      .font(Typography.meta)
    }
    .padding(16)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.border, lineWidth: 1))
    .accessibilityIdentifier("notifications.priming")
  }
}
