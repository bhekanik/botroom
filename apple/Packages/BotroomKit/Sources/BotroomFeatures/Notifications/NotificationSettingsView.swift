import BotroomCore
import BotroomDesign
import SwiftUI

struct NotificationSettingsView: View {
  let notifications: NotificationCoordinator
  let profile: ConnectionProfile
  let cookie: String
  let onSignedOut: @MainActor () -> Void

  var body: some View {
    Form {
      ProfileRows {
        NotificationSettingsSections(notifications: notifications, profile: profile, cookie: cookie, onSignedOut: onSignedOut)
      }
    }
    .formStyle(.grouped)
    #if os(iOS)
    .scrollContentBackground(.hidden)
    .background(Palette.background)
    #endif
    .navigationTitle(Copy.notifications)
  }
}

struct NotificationSettingsSections: View {
  let notifications: NotificationCoordinator
  let onSignedOut: @MainActor () -> Void
  @State private var store: NotificationSettingsStore
  @Environment(\.openURL) private var openURL

  init(notifications: NotificationCoordinator, profile: ConnectionProfile, cookie: String, onSignedOut: @escaping @MainActor () -> Void) {
    self.notifications = notifications
    self.onSignedOut = onSignedOut
    _store = State(initialValue: NotificationSettingsStore(profile: profile, cookie: cookie, onSignedOut: onSignedOut))
  }

  private var callingReadiness: (tone: ServiceTone, title: String, detail: String) {
    #if os(macOS)
    return (.off, "Calls ring your iPhone", "Start voice calls from this Mac anytime; incoming rings go to your iPhone.")
    #elseif targetEnvironment(simulator)
    return (.off, "Simulator cannot receive VoIP rings", "Install Botroom on a physical iPhone to test incoming phone rings.")
    #else
    if !store.callsOn {
      return (.off, "Phone calls are off", "Turn on Phone calls on iPhone so bots can ring you for scheduled or urgent calls.")
    }
    if notifications.hasVoipToken {
      return (.online, "This iPhone is ready to ring", "PushKit VoIP is registered. Calls follow Focus and Sleep unless Botroom is in Allowed Apps.")
    }
    return (.attention, "Waiting for iPhone VoIP registration", "Stay signed in with notifications allowed so this iPhone registers its calling token.")
    #endif
  }

  var body: some View {
    Section(Copy.notifications) {
      switch notifications.permission {
      case .notDetermined:
        Text(Copy.primingLine)
        Button(Copy.turnOn) { Task { await notifications.requestPermission() } }
          .accessibilityIdentifier("notifications.turnOn")
      case .denied:
        Text(Copy.notificationsOffInSystem).foregroundStyle(Palette.muted)
        if let url = NotificationCoordinator.systemSettingsURL {
          Button(Copy.openSystemSettings) { openURL(url) }
        }
      case .granted:
        Toggle(Copy.notifications, isOn: Binding(get: { notifications.isOn }, set: { on in Task { await notifications.setOn(on) } }))
          .accessibilityIdentifier("notifications.switch")
        Button(Copy.sendTest) { Task { await store.sendTest() } }
          .disabled(store.testing || !notifications.isOn)
          .accessibilityIdentifier("notifications.sendTest")
      }
      if let notice = store.notice, notice != .callsFailed {
        Text(words(notice)).font(Typography.meta).foregroundStyle(Palette.muted)
      }
    }
    .task {
      await notifications.refresh()
      await store.load()
    }

    Section {
      Toggle("Phone calls on iPhone", isOn: Binding(get: { store.callsOn }, set: { on in
        Haptics.play(.selection)
        Task { await store.setCallsOn(on) }
      }))
      .accessibilityIdentifier("notifications.calls")

      let readiness = callingReadiness
      HStack(alignment: .top, spacing: 10) {
        ServiceDot(tone: readiness.tone)
          .padding(.top, 5)
        VStack(alignment: .leading, spacing: 2) {
          Text(readiness.title)
            .font(Typography.meta.weight(.medium))
            .foregroundStyle(Palette.foreground)
          Text(readiness.detail)
            .font(Typography.caption)
            .foregroundStyle(Palette.muted)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .padding(.vertical, 2)
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("notifications.calls.readiness")

      if store.notice == .callsFailed {
        Text(words(.callsFailed))
          .font(Typography.meta)
          .foregroundStyle(Palette.destructive)
      }
    } header: {
      Text("Calls")
    } footer: {
      Text("Allow bots to ring your iPhone like a phone call for scheduled check-ins or urgent notifications. The lock screen shows only the bot’s name.")
    }

    if !store.bots.isEmpty {
      Section {
        ForEach(store.bots) { bot in
          VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(get: { !bot.muted }, set: { on in Task { await store.setMuted(!on, botId: bot.id) } })) {
              HStack(spacing: 10) {
                RosterFace(bot: RosterBot(id: bot.id, name: bot.name, face: bot.face), size: 24)
                Text(bot.name)
              }
            }
            .accessibilityIdentifier("notifications.bot.\(bot.id)")
            if store.callsOn && !bot.muted {
              Toggle(isOn: Binding(get: { bot.callOnNeedsYou }, set: { on in
                Haptics.play(.selection)
                Task { await store.setBotCalls(on, botId: bot.id) }
              })) {
                Label("Call me for urgent needs", systemImage: "phone")
                  .font(Typography.meta)
                  .foregroundStyle(Palette.muted)
              }
              .padding(.leading, 34)
              .accessibilityIdentifier("notifications.botCalls.\(bot.id)")
            }
          }
        }
      } header: {
        Text(Copy.bots)
      } footer: {
        Text(Copy.mutedBotsStillShow)
      }
    }
  }

  private func words(_ notice: NotificationSettingsStore.Notice) -> String {
    switch notice {
    case .muteFailed(let bot): Copy.muteFailed(bot)
    case .callsFailed: "Could not update call settings."
    case .testSent: Copy.testSent
    case .testFailed: Copy.testFailed
    case .unavailable: Copy.notificationsUnavailable
    }
  }
}
