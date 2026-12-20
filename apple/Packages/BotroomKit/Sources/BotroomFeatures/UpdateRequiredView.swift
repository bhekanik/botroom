import BotroomDesign
import SwiftUI
#if os(iOS)
import MarketplaceKit
#elseif os(macOS)
import StoreKit
#endif

nonisolated enum UpdateDestination: Sendable {
  case appStore
  case testFlight

  var url: URL {
    switch self {
    case .appStore: URL(string: "https://apps.apple.com/app/id6834351064")!
    case .testFlight: URL(string: "itms-beta://")!
    }
  }

  static func current() async -> Self {
    #if os(iOS)
    return destination(for: try? await AppDistributor.current)
    #elseif os(macOS)
    guard case .verified(let transaction)? = try? await AppTransaction.shared else { return .appStore }
    return destination(for: transaction.environment)
    #endif
  }

  #if os(iOS)
  static func destination(for distributor: AppDistributor?) -> Self {
    if case .testFlight? = distributor { return .testFlight }
    return .appStore
  }
  #elseif os(macOS)
  static func destination(for environment: AppStore.Environment) -> Self {
    environment == .sandbox ? .testFlight : .appStore
  }
  #endif
}

struct UpdateRequiredView: View {
  @State private var destination: UpdateDestination?

  var body: some View {
    VStack(spacing: 14) {
      WelcomeFace()
      Text(Copy.updateHeading).font(Typography.display)
      Text(Copy.updateLine).font(Typography.body).foregroundStyle(Palette.muted).multilineTextAlignment(.center)
      if let destination {
        Link(destination == .testFlight ? Copy.openTestFlight : Copy.openAppStore, destination: destination.url)
          .buttonStyle(.borderedProminent)
          .tint(Palette.primary)
          .accessibilityIdentifier("update.open")
          .padding(.top, 8)
      } else {
        ProgressView()
      }
    }
    .padding(32)
    .frame(maxWidth: 420)
    .task { destination = await UpdateDestination.current() }
  }
}
