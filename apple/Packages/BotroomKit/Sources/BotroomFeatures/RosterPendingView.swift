import BotroomDesign
import SwiftUI

struct RosterPendingView: View {
  let connected: Bool

  var body: some View {
    VStack(spacing: 20) {
      VStack(spacing: 12) {
        WelcomeFace(activity: connected ? .waiting : .idle, forceStill: true)
        Text(connected ? Copy.rosterLoading : Copy.rosterUnavailable)
          .font(Typography.body)
          .foregroundStyle(Palette.muted)
          .multilineTextAlignment(.center)
      }
      .padding(.horizontal, 40)
      if connected {
        RosterSkeleton(rows: 4)
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier(connected ? "roster.loading" : "roster.unavailable")
    .allowsHitTesting(false)
  }
}
