import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct SettingsPageLink<Destination: View, Label: View>: View {
  @ViewBuilder let destination: () -> Destination
  @ViewBuilder let label: () -> Label
  #if os(macOS)
  @Environment(\.macSettingsWindow) private var macSettingsWindow
  #endif

  var body: some View {
    #if os(macOS)
    if macSettingsWindow {
      NavigationLink { destination().modifier(MacSettingsBack()) } label: { label() }
    } else {
      NavigationLink(destination: destination, label: label)
    }
    #else
    NavigationLink(destination: destination, label: label)
    #endif
  }
}

extension SettingsPageLink where Label == Text {
  init(_ title: LocalizedStringKey, @ViewBuilder destination: @escaping () -> Destination) {
    self.init(destination: destination) { Text(title) }
  }
}

public struct SettingsView: View {
  @Bindable var store: AccountStore
  let profile: ConnectionProfile
  let room: RoomStore?
  private let isGeneralTab: Bool
  @State private var confirmSignOut = false
  @State private var confirmSwitchServer = false
  @State private var signingOut = false
  @State private var searchQuery = ""
  @Environment(NotificationCoordinator.self) private var notifications: NotificationCoordinator?

  public init(store: AccountStore, profile: ConnectionProfile, room: RoomStore? = nil, isGeneralTab: Bool = false) {
    self.store = store
    self.profile = profile
    self.room = room
    self.isGeneralTab = isGeneralTab
  }

  private var initials: String {
    profile.account.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
  }

  private var isSearching: Bool {
    #if os(iOS)
    return !searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    #else
    return false
    #endif
  }

  public var body: some View {
    Form {
      ProfileRows {
        if isSearching {
          SettingsSearchResultsView(
            query: searchQuery,
            store: store,
            profile: profile,
            room: room,
            notifications: notifications
          )
        } else {
          accountHeroSection
          workspaceSection
          personalSection
          capabilitiesSection
          if !isGeneralTab {
            SettingsAppearanceSection(room: room) {
              notificationsLink
            } textSize: {
              EmptyView()
            }
          }
          privacyAndSecuritySection
          aboutSection
          accountActionsSection
        }
      }
    }
    .task { if !isGeneralTab { await room?.viewSettings.refresh() } }
    .task { await room?.services.tools.workspace.watch() }
    .environment(store)
    .formStyle(.grouped)
    .toggleStyle(BotroomSwitchToggleStyle())
    #if os(iOS)
    .searchable(text: $searchQuery, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search settings")
    .scrollContentBackground(.hidden)
    .background(Palette.background)
    #endif
    .navigationTitle(Copy.settings)
    .confirmationDialog(Copy.signOutConfirm, isPresented: $confirmSignOut, titleVisibility: .visible) {
      Button(Copy.signOut, role: .destructive) {
        signingOut = true
        Task { await store.signOut(); signingOut = false }
      }
      Button(Copy.cancel, role: .cancel) {}
    } message: {
      Text(Copy.signOutDetail)
    }
    .confirmationDialog(Copy.switchServerConfirm, isPresented: $confirmSwitchServer, titleVisibility: .visible) {
      Button(Copy.switchServer, role: .destructive) {
        signingOut = true
        Task { await store.switchServer(); signingOut = false }
      }
      Button(Copy.cancel, role: .cancel) {}
    } message: {
      Text(Copy.switchServerDetail)
    }
  }

  private var accountHeroSection: some View {
    Section {
      HStack(spacing: 14) {
        ZStack {
          Circle()
            .fill(Color.indigo.gradient)
          Text(initials)
            .font(.title3.weight(.semibold))
            .foregroundStyle(.white)
        }
        .frame(width: 54, height: 54)
        .accessibilityHidden(true)

        VStack(alignment: .leading, spacing: 3) {
          Text(profile.account.name)
            .font(Typography.title)
            .foregroundStyle(Palette.foreground)
            .lineLimit(1)
          Text(profile.account.email)
            .font(Typography.meta)
            .foregroundStyle(Palette.muted)
            .lineLimit(1)
          HStack(spacing: 5) {
            Image(systemName: "server.rack")
              .font(.caption2)
              .accessibilityHidden(true)
            Text(profile.address.displayHost)
              .font(Typography.caption)
              .lineLimit(1)
          }
          .foregroundStyle(Palette.muted)
          .padding(.top, 1)
        }
        Spacer(minLength: 0)
      }
      .padding(.vertical, 6)
      .accessibilityElement(children: .combine)
    }
  }

  private var workspaceSection: some View {
    Section("Workspace") {
      if let room {
        if room.services.workspace?.owner == true {
          SettingsPageLink { HouseholdSharingView(room: room) } label: {
            SettingsRowLabel(title: "Household sharing", systemImage: "person.2.fill", color: .indigo)
          }
          .accessibilityIdentifier("settings.household")
        }
        SettingsPageLink { ServerConnectionView(page: room.services.connection) } label: {
          SettingsRowLabel(title: "Connection", systemImage: "antenna.radiowaves.left.and.right", color: .teal)
        }
        .accessibilityIdentifier("settings.connection")
        SettingsPageLink { DevicesView(store: room.services.signIns) } label: {
          SettingsRowLabel(title: "Devices", systemImage: "laptopcomputer.and.iphone", color: .blue)
        }
        .accessibilityIdentifier("settings.devices")
      }
      SettingsPageLink { AccountPasskeysView(account: store, profile: profile) } label: {
        SettingsRowLabel(title: "Passkeys", systemImage: "person.badge.key.fill", color: .mint)
      }
      .accessibilityIdentifier("settings.passkeys")
    }
  }

  @ViewBuilder private var personalSection: some View {
    if let room {
      Section("Personal") {
        #if os(iOS)
        WatchRecordingLink()
        #endif
        SettingsPageLink {
          AboutYouView(settings: room.aboutYou, bots: room.bots, address: profile.address)
        } label: {
          SettingsRowLabel(title: "About you", systemImage: "person.text.rectangle.fill", color: .blue)
        }
        .accessibilityIdentifier("settings.aboutYou")

        SettingsPageLink {
          PeopleView(room: room)
        } label: {
          SettingsRowLabel(title: "People", systemImage: "person.2.crop.square.stack.fill", color: .indigo)
        }
        .accessibilityIdentifier("settings.people")

        SettingsPageLink {
          TimezoneSettingsView(settings: room.timezonePreference)
        } label: {
          LabeledContent {
            Text((room.timezonePreference.selected ?? room.timeZone?.identifier).map { TimezoneOption(id: $0).place } ?? "Not set")
              .foregroundStyle(Palette.muted)
          } label: {
            SettingsRowLabel(title: "Timezone", systemImage: "clock.fill", color: .cyan)
          }
        }
        .accessibilityIdentifier("settings.timezone")

        SettingsPageLink {
          QuietHoursSettingsView(room: room)
        } label: {
          SettingsRowLabel(title: "Quiet hours", systemImage: "moon.zzz.fill", color: .indigo)
        }
        .accessibilityIdentifier("settings.quietHours")
      }
    }
  }

  @ViewBuilder private var capabilitiesSection: some View {
    if let room {
      Section("Capabilities") {
        if !isGeneralTab {
          NavigationLink {
            ModelsSettingsView(room: room)
          } label: {
            SettingsRowLabel(title: "Models", systemImage: "cpu.fill", color: .purple)
          }
          .accessibilityIdentifier("settings.models")
        }

        SettingsPageLink {
          ToolsSettingsView(room: room)
        } label: {
          SettingsRowLabel(title: "Tools", systemImage: "wrench.and.screwdriver.fill", color: .orange)
        }
        .accessibilityIdentifier("settings.tools")

        SettingsPageLink {
          ComputersSettingsView(room: room)
        } label: {
          SettingsRowLabel(title: "Computers", systemImage: "desktopcomputer", color: .gray)
        }
        .accessibilityIdentifier("settings.computers")

        SettingsPageLink {
          PhoneSettingsView(room: room)
        } label: {
          SettingsRowLabel(title: "Outbound phone", systemImage: "phone.arrow.up.right.fill", color: .green)
        }
        .accessibilityIdentifier("settings.outboundPhone")

        SettingsPageLink {
          UsageSettingsView(room: room)
        } label: {
          SettingsRowLabel(title: "Usage & limits", systemImage: "chart.bar.fill", color: .indigo)
        }
        .accessibilityIdentifier("settings.usage")

        if let doctor = room.services.workspace?.doctor {
          DoctorSettingsRow(room: room, doctor: doctor)
        }
      }
    }
  }

  @ViewBuilder private var notificationsLink: some View {
    if let notifications, let cookie = store.sessionCookie() {
      NavigationLink {
        NotificationSettingsView(notifications: notifications, profile: profile, cookie: cookie) { [store, profile] in store.sessionEnded(for: profile) }
      } label: {
        SettingsRowLabel(title: Copy.notifications, systemImage: "bell.badge.fill", color: .red)
      }
      .accessibilityIdentifier("settings.notifications")
    }
  }

  @ViewBuilder private var privacyAndSecuritySection: some View {
    if let room {
      Section("Privacy & Security") {
        if !isGeneralTab {
          NavigationLink {
            SettingsPlaceView(place: .safety, room: room)
          } label: {
            SettingsRowLabel(title: "Safety", systemImage: "checkmark.shield.fill", color: .green)
          }
          .accessibilityIdentifier("settings.safety")
        }

        SettingsPageLink {
          SettingsPlaceView(place: .secrets, room: room)
        } label: {
          SettingsRowLabel(title: "Keys and passwords", systemImage: "key.fill", color: .gray)
        }
        .accessibilityIdentifier("settings.secrets")

        if let appLock = AppLockCoordinator.installed {
          Toggle(isOn: Binding(
            get: { appLock.enabled },
            set: { want in
              Haptics.play(.selection)
              Task { _ = await appLock.setEnabled(want) }
            }
          )) {
            SettingsRowLabel(
              title: "Lock with \(appLock.biometricName)",
              subtitle: "Hides conversations in the app switcher and requires \(appLock.biometricName) when returning.",
              systemImage: "lock.shield.fill",
              color: .green
            )
          }
          .disabled(!appLock.isAvailable && !appLock.enabled)
          .accessibilityIdentifier("settings.appLock")
          if let error = appLock.errorMessage {
            Text(error)
              .font(Typography.caption)
              .foregroundStyle(Palette.destructive)
          }
        }
      }
    }
  }

  private var aboutSection: some View {
    Section(Copy.about) {
      Link(destination: BotroomHelp.privacy) {
        SettingsRowLabel(title: "Privacy policy", systemImage: "hand.raised.fill", color: .blue)
      }
      .accessibilityIdentifier("settings.privacyPolicy")
      Link(destination: BotroomHelp.support) {
        SettingsRowLabel(title: "Support", systemImage: "questionmark.circle.fill", color: .gray)
      }
      .accessibilityIdentifier("settings.support")
      LabeledContent {
        Text(Self.versionText)
          .foregroundStyle(Palette.muted)
          .monospacedDigit()
      } label: {
        SettingsRowLabel(title: Copy.version, systemImage: "info.circle.fill", color: .gray)
      }
      if let room {
        SettingsPageLink { OutsideServicesView(room: room) } label: {
          SettingsRowLabel(
            title: "Services & technology",
            subtitle: "Who receives your data, their terms, and what Botroom is built on.",
            systemImage: "globe",
            color: .blue
          )
        }
        .accessibilityIdentifier("settings.services")

        if room.viewSettings.selected {
          SettingsPageLink { AdvancedSettingsView(room: room) } label: {
            SettingsRowLabel(
              title: "Advanced",
              subtitle: "The activity log, API tokens, approval numbers and diagnostics.",
              systemImage: "slider.horizontal.3",
              color: .gray
            )
          }
          .accessibilityIdentifier("settings.advanced")
        }
      }
      if let notes = Self.whatsNew {
        SettingsPageLink { WhatsNewView(notes: notes) } label: {
          SettingsRowLabel(title: Copy.whatsNew, systemImage: "newspaper.fill", color: .orange)
        }
        .accessibilityIdentifier("settings.whatsNew")
      }
      SettingsPageLink { AcknowledgementsView() } label: {
        SettingsRowLabel(title: Copy.acknowledgements, systemImage: "doc.text.fill", color: .gray)
      }
      .accessibilityIdentifier("settings.acknowledgements")
    }
  }

  private var accountActionsSection: some View {
    Section {
      Link(destination: profile.address.origin) {
        SettingsRowLabel(title: Copy.manageOnWeb, systemImage: "arrow.up.right.square.fill", color: .blue)
      }
      Button {
        Haptics.play(.tap)
        confirmSwitchServer = true
      } label: {
        SettingsRowLabel(title: Copy.switchServer, systemImage: "arrow.left.arrow.right", color: .orange)
      }
      .accessibilityIdentifier("settings.switchServer")
      .disabled(signingOut)

      Button(role: .destructive) {
        Haptics.play(.warning)
        confirmSignOut = true
      } label: {
        SettingsRowLabel(
          title: signingOut ? "Signing out…" : Copy.signOut,
          subtitle: "Stop sharing new requests from this device. Scheduled work on your server can continue.",
          systemImage: "rectangle.portrait.and.arrow.right",
          color: .red,
          titleColor: Palette.destructive
        )
      }
      .accessibilityIdentifier("settings.signOut")
      .disabled(signingOut)
    }
  }

  static var whatsNew: String? {
    guard let url = Bundle.main.url(forResource: "WhatsNew", withExtension: "txt"),
          let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  static var versionText: String {
    let info = Bundle.main.infoDictionary ?? [:]
    let version = info["CFBundleShortVersionString"] as? String ?? "?"
    let build = info["CFBundleVersion"] as? String ?? "?"
    return "\(version) (\(build))"
  }
}

struct SettingsAppearanceSection<Leading: View, TextSize: View>: View {
  let room: RoomStore?
  @ViewBuilder var leading: () -> Leading
  @ViewBuilder var textSize: () -> TextSize
  @AppStorage(AppearancePreference.storageKey) private var appearance = AppearancePreference.system
  @AppStorage(AccentPreference.storageKey) private var accent = AccentPreference.bot
  @AppStorage(MotionPreference.storageKey) private var reduceMotion = false
  @AppStorage(HapticsPreference.storageKey) private var hapticsEnabled = true

  var body: some View {
    Section {
      leading()
      Picker(selection: $appearance) {
        ForEach(AppearancePreference.allCases) { preference in
          Text(preference.title).tag(preference)
        }
      } label: {
        SettingsRowLabel(title: Copy.colorScheme, systemImage: "circle.lefthalf.filled", color: .indigo)
      }
      .accessibilityIdentifier("settings.appearance")

      Picker(selection: $accent) {
        ForEach(AccentPreference.allCases) { preference in
          Text(preference.title).tag(preference)
        }
      } label: {
        SettingsRowLabel(title: Copy.accent, systemImage: "paintpalette.fill", color: .purple)
      }
      .accessibilityIdentifier("settings.accent")

      textSize()

      Toggle(isOn: $hapticsEnabled) {
        SettingsRowLabel(title: "Haptics", systemImage: "iphone.radiowaves.left.and.right", color: .orange)
      }
      .accessibilityIdentifier("settings.haptics")

      Toggle(isOn: $reduceMotion) {
        SettingsRowLabel(title: Copy.reduceMotion, systemImage: "figure.walk.motion", color: .teal)
      }
      .accessibilityIdentifier("settings.reduceMotion")

      if let settings = room?.viewSettings {
        NerdViewSetting(settings: settings)
      }
    } header: {
      Text(Copy.appearance)
    } footer: {
      Text("\(Copy.accentDetail) Haptics give tactile feedback on actions. \(Copy.reduceMotionDetail)")
        .font(Typography.caption)
        .foregroundStyle(Palette.muted)
    }
    .onChange(of: appearance) { _, _ in Haptics.play(.selection) }
    .onChange(of: accent) { _, _ in Haptics.play(.selection) }
    .onChange(of: reduceMotion) { _, _ in Haptics.play(.selection) }
    .onChange(of: hapticsEnabled) { _, on in if on { Haptics.play(.selection) } }
  }
}

struct WhatsNewView: View {
  let notes: String
  var body: some View {
    ScrollView {
      Text(notes)
        .font(Typography.body)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
    }
    .navigationTitle(Copy.whatsNew)
  }
}

struct AcknowledgementsView: View {
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        ForEach(Acknowledgements.all, id: \.title) { item in
          VStack(alignment: .leading, spacing: 8) {
            Text(item.title).font(Typography.name)
            Text(item.text).font(Typography.mono).foregroundStyle(Palette.muted).textSelection(.enabled)
          }
        }
      }
      .padding(20)
    }
    .navigationTitle(Copy.acknowledgements)
  }
}
