import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

public struct RootView: View {
  @Bindable var store: AccountStore
  let rooms: RoomHub
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage(MotionPreference.storageKey) private var appReduced = false

  public init(store: AccountStore, rooms: RoomHub) {
    self.store = store
    self.rooms = rooms
  }

  #if DEBUG
  public static var usesConversationFixture: Bool { NativeHomeFixture.requested || ConversationScrollFixture.requested || GroupConversationFixture.requested || MessageContentPrototype.requested }
  #endif

  public var body: some View {
    ZStack {
      Palette.background.ignoresSafeArea()
      #if DEBUG
      if NativeHomeFixture.requested { NativeHomeFixture(account: store, rooms: rooms) }
      else if MessageContentPrototype.requested { MessageContentPrototype() }
      else if GroupConversationFixture.requested { GroupConversationFixture() }
      else if ConversationScrollFixture.requested { ConversationScrollFixture() }
      else if FaceBenchView.requested { FaceBenchView() } else { phaseView }
      #else
      phaseView
      #endif
    }
    .modifier(MotionPreferences())
    .modifier(AppearancePreferences())
    .foregroundStyle(Palette.foreground)
    .tint(Palette.primary)
    .toggleStyle(BotroomSwitchToggleStyle())
    .animation(.timingCurve(0.2, 0.8, 0.2, 1, duration: MotionPreference.reduced(system: systemReduced, app: appReduced) ? 0.08 : 0.2), value: store.phase)
    .task {
      #if DEBUG
      if Self.usesConversationFixture { return }
      #endif
      if store.phase == .launching { await store.launch() }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active, store.currentProfile != nil { Task { await store.refresh() } }
    }
    .alert(
      Copy.switchServerConfirm,
      isPresented: Binding(
        get: { store.pendingServerSwitch != nil },
        set: { if !$0 { store.cancelPendingServerSwitch() } }
      ),
      presenting: store.pendingServerSwitch
    ) { _ in
      Button(Copy.switchServer, role: .destructive) {
        Task { await store.confirmPendingServerSwitch() }
      }
      Button(Copy.cancel, role: .cancel) {
        store.cancelPendingServerSwitch()
      }
    } message: { next in
      Text("Switch to \(next.displayHost)? This signs you out of your current server on this device.")
    }
  }

  @ViewBuilder private var phaseView: some View {
    switch store.phase {
    case .launching:
      Color.clear
    case .signedOut(let notice):
      WelcomeView(store: store, notice: notice)
        .transition(.opacity)
    case .needsPermission(let profile):
      ServicePermissionView(store: store, profile: profile)
        .transition(.opacity)
    case .signedIn(let profile):
      HomeView(store: store, profile: profile, rooms: rooms)
        .modifier(FollowsDeviceTimezone(room: rooms.room(for: profile)))
        .transition(.opacity)
    case .updateRequired:
      UpdateRequiredView()
    }
  }
}
