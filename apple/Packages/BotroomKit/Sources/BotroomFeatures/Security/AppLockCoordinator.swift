import BotroomCore
import BotroomDesign
import LocalAuthentication
import Observation
import SwiftUI
#if os(iOS)
import UIKit
#endif

@MainActor
@Observable
public final class AppLockCoordinator {
  public private(set) static weak var installed: AppLockCoordinator?

  public let policy: AppLockPolicy
  public var enabled: Bool { policy.enabled }
  public var unlocked: Bool { policy.unlocked }
  public var covered: Bool { policy.covered }
  public var authenticating: Bool { policy.authenticating }
  public var errorMessage: String? { policy.errorMessage }
  public var isAvailable: Bool { policy.isAvailable }

  public var biometricName: String {
    let context = LAContext()
    _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    switch context.biometryType {
    case .faceID: return "Face ID"
    case .touchID: return "Touch ID"
    case .opticID: return "Optic ID"
    default: return "Passcode"
    }
  }

  #if os(iOS)
  @ObservationIgnored private var coverWindows: [ObjectIdentifier: (window: UIWindow, previousKey: UIWindow?)] = [:]
  #endif
  @ObservationIgnored private let auth = DeviceBiometricAuth()

  public init() {
    let auth = self.auth
    policy = AppLockPolicy(
      canAuthenticate: { auth.available() },
      authenticate: { await auth.authenticate(reason: $0) },
      cancelAuthentication: { auth.cancel() }
    )
    policy.stateDidChange = { [weak self] in self?.updateCover() }
  }

  public func install() {
    Self.installed = self
    updateCover()
  }

  public func sceneChanged(_ next: ScenePhase) {
    switch next {
    case .active: policy.sceneChanged(.active)
    case .inactive: policy.sceneChanged(.inactive)
    case .background: policy.sceneChanged(.background)
    @unknown default: policy.sceneChanged(.inactive)
    }
    if next == .active, policy.enabled, !policy.unlocked {
      unlock()
    }
  }

  public func setEnabled(_ want: Bool) async -> Bool {
    if want {
      return await policy.enable()
    } else {
      policy.disable()
      return true
    }
  }

  public func unlock() {
    Task { _ = await policy.unlock() }
  }

  private func updateCover() {
    #if os(iOS)
    let covered = policy.covered
    if !covered {
      for (_, item) in coverWindows {
        item.window.isHidden = true
        item.previousKey?.makeKey()
      }
      coverWindows.removeAll()
      return
    }
    for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
      let key = ObjectIdentifier(scene)
      guard coverWindows[key] == nil else { continue }
      let previousKey = scene.windows.first(where: \.isKeyWindow)
      let window = UIWindow(windowScene: scene)
      window.windowLevel = .alert + 1
      window.backgroundColor = .systemBackground
      window.rootViewController = UIHostingController(rootView: AppLockCoverView(lock: self))
      coverWindows[key] = (window, previousKey)
      window.makeKeyAndVisible()
    }
    #endif
  }
}

public struct AppLockCoverView: View {
  let lock: AppLockCoordinator

  public init(lock: AppLockCoordinator) {
    self.lock = lock
  }

  public var body: some View {
    ZStack {
      Palette.background.ignoresSafeArea()
      VStack(spacing: 16) {
        Image(systemName: lock.enabled ? "lock.fill" : "bubble.left.and.bubble.right.fill")
          .font(.system(size: 32, weight: .medium))
          .foregroundStyle(Palette.primary)
          .accessibilityHidden(true)

        Text(lock.enabled ? "Botroom is locked" : "Botroom")
          .font(Typography.title)
          .foregroundStyle(Palette.foreground)

        if lock.enabled && !lock.unlocked {
          if lock.authenticating {
            ProgressView()
          } else {
            Button("Unlock with \(lock.biometricName)") {
              Haptics.play(.tap)
              lock.unlock()
            }
            .buttonStyle(.borderedProminent)
            .tint(Palette.primary)
            .foregroundStyle(Palette.primaryForeground)
            .accessibilityIdentifier("applock.unlock")
          }
          if let error = lock.errorMessage {
            Text(error)
              .font(Typography.caption)
              .foregroundStyle(Palette.muted)
              .multilineTextAlignment(.center)
          }
        }
      }
      .padding(32)
    }
  }
}

@MainActor
private final class DeviceBiometricAuth {
  private var context: LAContext?

  func available() -> Bool {
    LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
  }

  func authenticate(reason: String) async -> Bool {
    let context = LAContext()
    self.context = context
    defer { if self.context === context { self.context = nil } }
    return (try? await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) == true
  }

  func cancel() {
    context?.invalidate()
    context = nil
  }
}
