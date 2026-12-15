#if os(macOS)
import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

@MainActor @Observable
public final class MacSettingsSelection {
  enum Tab: String { case general = "General", appearance = "Appearance", notifications = "Notifications", models = "Models", safety = "Safety" }
  var tab = Tab.general

  public init() {}
}

extension EnvironmentValues {
  @Entry var macSettingsWindow = false
}

struct MacSettingsBack: ViewModifier {
  @Environment(\.dismiss) private var dismiss

  func body(content: Content) -> some View {
    content
      .navigationBarBackButtonHidden()
      .safeAreaInset(edge: .top, spacing: 0) {
        Button("Back", systemImage: "chevron.backward") { dismiss() }
          .labelStyle(.titleAndIcon)
          .keyboardShortcut("[", modifiers: .command)
          .accessibilityLabel("Back")
          .accessibilityIdentifier("settings.back")
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 20)
          .padding(.vertical, 8)
          .background(.bar)
      }
  }
}

public struct MacSettingsView: View {
  @Bindable var selection: MacSettingsSelection
  @Bindable var store: AccountStore
  let profile: ConnectionProfile
  let room: RoomStore?
  @AppStorage("conversation.textSize") private var conversationTextSize = ConversationTextSize.normal
  @Environment(NotificationCoordinator.self) private var notifications: NotificationCoordinator?

  public init(store: AccountStore, profile: ConnectionProfile, room: RoomStore? = nil, selection: MacSettingsSelection = MacSettingsSelection()) {
    self.selection = selection
    self.store = store
    self.profile = profile
    self.room = room
  }

  public var body: some View {
    TabView(selection: $selection.tab) {
      NavigationStack {
        SettingsView(store: store, profile: profile, room: room, isGeneralTab: true)
      }
      .tabItem {
        Label("General", systemImage: "gearshape")
      }
      .tag(MacSettingsSelection.Tab.general)

      Form {
        SettingsAppearanceSection(room: room) {
          EmptyView()
        } textSize: {
          Stepper(
            value: $conversationTextSize,
            in: ConversationTextSize.limits
          ) {
            SettingsRowLabel(
              title: "Conversation text size",
              subtitle: "\(conversationTextSize) pt",
              systemImage: "textformat.size",
              color: .blue
            )
          }
          .accessibilityIdentifier("settings.conversationTextSize")
        }
      }
      .formStyle(.grouped)
      .tabItem {
        Label("Appearance", systemImage: "paintbrush")
      }
      .tag(MacSettingsSelection.Tab.appearance)

      if let notifications, let cookie = store.sessionCookie() {
        NavigationStack {
          NotificationSettingsView(notifications: notifications, profile: profile, cookie: cookie) { [store, profile] in
            store.sessionEnded(for: profile)
          }
        }
        .tabItem {
          Label("Notifications", systemImage: "bell.badge")
        }
        .tag(MacSettingsSelection.Tab.notifications)
      }

      if let room {
        NavigationStack {
          ModelsSettingsView(room: room)
        }
        .tabItem {
          Label("Models", systemImage: "cpu")
        }
        .tag(MacSettingsSelection.Tab.models)

        NavigationStack {
          SettingsPlaceView(place: .safety, room: room)
        }
        .tabItem {
          Label("Safety", systemImage: "checkmark.shield")
        }
        .tag(MacSettingsSelection.Tab.safety)
      }
    }
    .environment(\.macSettingsWindow, true)
    .task { await room?.viewSettings.refresh() }
    .frame(minWidth: 560, idealWidth: 620, minHeight: 540, idealHeight: 620)
    .toggleStyle(BotroomSwitchToggleStyle())
  }
}
#endif
