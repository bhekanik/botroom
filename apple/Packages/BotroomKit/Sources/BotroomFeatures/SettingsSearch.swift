import BotroomCore
import BotroomDesign
import SwiftUI

struct SettingsSearchItem: Identifiable, Equatable {
  enum Target: Equatable {
    case household
    case connection
    case devices
    case passkeys
    case aboutYou
    case people
    case timezone
    case quietHours
    case models
    case tools
    case appConnections
    case webSearch
    case voice
    case homeAssistant
    case appleHealth
    case whatsapp
    case jobSearch
    case skills
    case computers
    case phone
    case usage
    case doctor
    case notifications
    case safety
    case secrets
    case services
    case advanced
    case whatsNew
    case acknowledgements
  }

  let id: String
  let title: String
  let section: String
  let systemImage: String
  let color: Color
  let keywords: [String]
  let target: Target

  var searchText: String { ([title, section] + keywords).joined(separator: "\n") }
}

struct SettingsSearchResult: Equatable {
  let items: [SettingsSearchItem]
  let showAppearance: Bool
  let showAppLock: Bool

  var isEmpty: Bool { items.isEmpty && !showAppearance && !showAppLock }
}

enum SettingsSearchIndex {
  private static let appearanceText = [
    "appearance", "color scheme", "colour scheme", "theme", "dark mode", "light mode",
    "follow system", "accent", "haptics", "reduce motion", "nerd view", "steps", "details",
  ].joined(separator: "\n")

  private static let appLockText = [
    "lock", "app lock", "face id", "touch id", "biometric", "passcode", "privacy", "security", "hide",
  ].joined(separator: "\n")

  static func catalog(
    hasRoom: Bool,
    isOwner: Bool,
    hasDoctor: Bool,
    hasNotifications: Bool,
    nerdView: Bool,
    hasWhatsNew: Bool
  ) -> [SettingsSearchItem] {
    var list: [SettingsSearchItem] = []
    if hasRoom {
      if isOwner {
        list.append(SettingsSearchItem(
          id: "household", title: "Household sharing", section: "Workspace",
          systemImage: "person.2.fill", color: .indigo,
          keywords: ["family", "members", "invite", "share", "keys"], target: .household
        ))
      }
      list.append(SettingsSearchItem(
        id: "connection", title: "Connection", section: "Workspace",
        systemImage: "antenna.radiowaves.left.and.right", color: .teal,
        keywords: ["server", "address", "origin", "tailscale", "network"], target: .connection
      ))
      list.append(SettingsSearchItem(
        id: "devices", title: "Devices", section: "Workspace",
        systemImage: "laptopcomputer.and.iphone", color: .blue,
        keywords: ["signed in", "sign-in", "iphone", "mac", "revoke"], target: .devices
      ))
    }
    list.append(SettingsSearchItem(
      id: "passkeys", title: "Passkeys", section: "Workspace",
      systemImage: "person.badge.key.fill", color: .mint,
      keywords: ["sign in", "sign-in", "face id", "touch id", "password", "security"], target: .passkeys
    ))
    if hasRoom {
      list.append(contentsOf: [
        SettingsSearchItem(
          id: "aboutYou", title: "About you", section: "Personal",
          systemImage: "person.text.rectangle.fill", color: .blue,
          keywords: ["memory", "memories", "personal", "remember", "facts", "me"], target: .aboutYou
        ),
        SettingsSearchItem(
          id: "people", title: "People", section: "Personal",
          systemImage: "person.2.crop.square.stack.fill", color: .indigo,
          keywords: ["contacts", "family", "friends", "colleagues", "relationships", "aliases"], target: .people
        ),
        SettingsSearchItem(
          id: "timezone", title: "Timezone", section: "Personal",
          systemImage: "clock.fill", color: .cyan,
          keywords: ["time zone", "clock", "city", "region", "schedule"], target: .timezone
        ),
        SettingsSearchItem(
          id: "quietHours", title: "Quiet hours", section: "Personal",
          systemImage: "moon.zzz.fill", color: .indigo,
          keywords: ["sleep", "sabbath", "do not disturb", "dnd", "quiet mode", "bedtime"], target: .quietHours
        ),
        SettingsSearchItem(
          id: "models", title: "Models", section: "Capabilities",
          systemImage: "cpu.fill", color: .purple,
          keywords: ["chatgpt", "openrouter", "api key", "ollama", "providers", "fallback", "background", "default model"], target: .models
        ),
        SettingsSearchItem(
          id: "tools", title: "Tools", section: "Capabilities",
          systemImage: "wrench.and.screwdriver.fill", color: .orange,
          keywords: ["integrations", "connectors", "keep pages", "expiry"], target: .tools
        ),
        SettingsSearchItem(
          id: "appConnections", title: "App connections", section: "Tools",
          systemImage: "square.grid.2x2.fill", color: .orange,
          keywords: ["google", "gmail", "calendar", "drive", "sheets", "docs", "github", "accounts", "composio", "connect apps"], target: .appConnections
        ),
        SettingsSearchItem(
          id: "webSearch", title: "Web search", section: "Tools",
          systemImage: "magnifyingglass", color: .orange,
          keywords: ["search", "internet", "tavily", "exa", "api key", "browse", "research"], target: .webSearch
        ),
        SettingsSearchItem(
          id: "voice", title: "Voice", section: "Tools",
          systemImage: "waveform", color: .orange,
          keywords: ["microphone", "dictation", "live voice calls", "speech", "read aloud", "speak", "tts", "stt", "groq", "deepgram"], target: .voice
        ),
        SettingsSearchItem(
          id: "homeAssistant", title: "Home Assistant", section: "Tools",
          systemImage: "house.fill", color: .orange,
          keywords: ["home", "lights", "smart home", "devices", "switch"], target: .homeAssistant
        ),
        SettingsSearchItem(
          id: "appleHealth", title: "Apple Health", section: "Tools",
          systemImage: "heart.fill", color: .red,
          keywords: ["health", "sleep", "hrv", "readiness", "workouts", "apple watch", "fitbit"], target: .appleHealth
        ),
        SettingsSearchItem(
          id: "whatsapp", title: "WhatsApp", section: "Tools",
          systemImage: "message.fill", color: .green,
          keywords: ["whatsapp", "messages", "qr", "pairing", "linked devices", "sim", "number", "voice replies", "later updates"], target: .whatsapp
        ),
        SettingsSearchItem(
          id: "jobSearch", title: "Job search", section: "Tools",
          systemImage: "briefcase.fill", color: .orange,
          keywords: ["firecrawl", "jobs", "roles", "hiring", "careers"], target: .jobSearch
        ),
        SettingsSearchItem(
          id: "skills", title: "Skills", section: "Tools",
          systemImage: "checklist", color: .orange,
          keywords: ["instructions", "import", "routines"], target: .skills
        ),
        SettingsSearchItem(
          id: "computers", title: "Computers", section: "Capabilities",
          systemImage: "desktopcomputer", color: .gray,
          keywords: ["coding agents", "codex", "claude code", "pairing", "worker", "mac", "macbook", "linux", "cli", "local tools"], target: .computers
        ),
        SettingsSearchItem(
          id: "phone", title: "Outbound phone", section: "Capabilities",
          systemImage: "phone.arrow.up.right.fill", color: .green,
          keywords: ["phone", "outbound calls", "agentphone", "vapi", "twilio", "caller id", "takeover"], target: .phone
        ),
        SettingsSearchItem(
          id: "usage", title: "Usage & limits", section: "Capabilities",
          systemImage: "chart.bar.fill", color: .indigo,
          keywords: ["spending", "billing", "cost", "budgets", "limits"], target: .usage
        ),
      ])
      if hasDoctor {
        list.append(SettingsSearchItem(
          id: "doctor", title: "Doctor", section: "Capabilities",
          systemImage: "stethoscope", color: .teal,
          keywords: ["retry", "failed", "heal", "logs", "diagnostics", "audit"], target: .doctor
        ))
      }
    }
    if hasNotifications {
      list.append(SettingsSearchItem(
        id: "notifications", title: Copy.notifications, section: "Appearance",
        systemImage: "bell.badge.fill", color: .red,
        keywords: ["alerts", "push", "ring my iphone", "urgent alerts", "phone calls on iphone"], target: .notifications
      ))
    }
    if hasRoom {
      list.append(contentsOf: [
        SettingsSearchItem(
          id: "safety", title: "Safety", section: "Privacy & Security",
          systemImage: "checkmark.shield.fill", color: .green,
          keywords: ["permissions", "trust", "rules", "approvals", "grants", "allowed", "revoke", "audit", "auto-review", "file access"], target: .safety
        ),
        SettingsSearchItem(
          id: "secrets", title: "Keys and passwords", section: "Privacy & Security",
          systemImage: "key.fill", color: .gray,
          keywords: ["secrets", "password", "api key", "credential", "vault"], target: .secrets
        ),
        SettingsSearchItem(
          id: "services", title: "Services & technology", section: Copy.about,
          systemImage: "globe", color: .blue,
          keywords: ["dpa", "data processing", "privacy", "third party", "processors", "vendors", "open source", "licence", "license"], target: .services
        ),
      ])
      if nerdView {
        list.append(SettingsSearchItem(
          id: "advanced", title: "Advanced", section: Copy.about,
          systemImage: "slider.horizontal.3", color: .gray,
          keywords: ["activity", "log", "diagnostics", "live updates", "approval numbers", "api"], target: .advanced
        ))
      }
    }
    if hasWhatsNew {
      list.append(SettingsSearchItem(
        id: "whatsNew", title: Copy.whatsNew, section: Copy.about,
        systemImage: "newspaper.fill", color: .orange,
        keywords: ["release notes", "changes", "updates"], target: .whatsNew
      ))
    }
    list.append(SettingsSearchItem(
      id: "acknowledgements", title: Copy.acknowledgements, section: Copy.about,
      systemImage: "doc.text.fill", color: .gray,
      keywords: ["open source", "licences", "licenses", "credits"], target: .acknowledgements
    ))
    return list
  }

  static func search(
    _ query: String,
    hasRoom: Bool,
    isOwner: Bool,
    hasDoctor: Bool,
    hasNotifications: Bool,
    nerdView: Bool,
    hasWhatsNew: Bool,
    hasAppLock: Bool
  ) -> SettingsSearchResult {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      return SettingsSearchResult(items: [], showAppearance: false, showAppLock: false)
    }
    let lowered = trimmed.lowercased()
    let all = catalog(
      hasRoom: hasRoom,
      isOwner: isOwner,
      hasDoctor: hasDoctor,
      hasNotifications: hasNotifications,
      nerdView: nerdView,
      hasWhatsNew: hasWhatsNew
    )
    let matched = all.filter { SearchTerms.matchesAll($0.searchText, query: trimmed) }
    let ranked = matched.sorted { lhs, rhs in
      let lhsTitle = lhs.title.lowercased().contains(lowered)
      let rhsTitle = rhs.title.lowercased().contains(lowered)
      if lhsTitle != rhsTitle { return lhsTitle }
      return false
    }
    return SettingsSearchResult(
      items: ranked,
      showAppearance: SearchTerms.matchesAll(appearanceText, query: trimmed),
      showAppLock: hasRoom && hasAppLock && SearchTerms.matchesAll(appLockText, query: trimmed)
    )
  }
}

struct SettingsSearchResultsView: View {
  let query: String
  @Bindable var store: AccountStore
  let profile: ConnectionProfile
  let room: RoomStore?
  let notifications: NotificationCoordinator?

  private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var result: SettingsSearchResult {
    SettingsSearchIndex.search(
      trimmed,
      hasRoom: room != nil,
      isOwner: room?.services.workspace?.owner == true,
      hasDoctor: room?.services.workspace?.doctor != nil,
      hasNotifications: notifications != nil && store.sessionCookie() != nil,
      nerdView: room?.viewSettings.selected == true,
      hasWhatsNew: SettingsView.whatsNew != nil,
      hasAppLock: AppLockCoordinator.installed != nil
    )
  }

  var body: some View {
    if result.isEmpty {
      ContentUnavailableView.search(text: trimmed)
    } else {
      if !result.items.isEmpty {
        Section("Settings") {
          ForEach(result.items) { item in
            SettingsPageLink {
              destination(for: item.target)
            } label: {
              SettingsRowLabel(
                title: item.title,
                subtitle: item.section,
                systemImage: item.systemImage,
                color: item.color
              )
            }
            .accessibilityIdentifier("settings.search.\(item.id)")
          }
        }
      }
      if result.showAppearance {
        SettingsAppearanceSection(room: room) {
          EmptyView()
        } textSize: {
          EmptyView()
        }
      }
      if result.showAppLock, let appLock = AppLockCoordinator.installed {
        Section("Privacy & Security") {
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
          .accessibilityIdentifier("settings.search.appLock")
        }
      }
    }
  }

  @ViewBuilder
  private func destination(for target: SettingsSearchItem.Target) -> some View {
    switch target {
    case .household:
      if let room { HouseholdSharingView(room: room) }
    case .connection:
      if let room { ServerConnectionView(page: room.services.connection) }
    case .devices:
      if let room { DevicesView(store: room.services.signIns) }
    case .passkeys:
      AccountPasskeysView(account: store, profile: profile)
    case .aboutYou:
      if let room { AboutYouView(settings: room.aboutYou, bots: room.bots, address: profile.address) }
    case .people:
      if let room { PeopleView(room: room) }
    case .timezone:
      if let room { TimezoneSettingsView(settings: room.timezonePreference) }
    case .quietHours:
      if let room { QuietHoursSettingsView(room: room) }
    case .models:
      if let room { ModelsSettingsView(room: room) }
    case .tools:
      if let room { ToolsSettingsView(room: room) }
    case .appConnections:
      if let room { AppConnectionsView(room: room) }
    case .webSearch:
      if let room { WebSearchSettingsView(room: room) }
    case .voice:
      if let room { VoicePreferencesView(room: room) }
    case .homeAssistant:
      if let room { HomeAssistantSettingsView(room: room) }
    case .appleHealth:
      if let room { AppleHealthSettingsView(room: room) }
    case .whatsapp:
      if let room { WhatsAppSettingsView(room: room) }
    case .jobSearch:
      if let room { JobSearchSettingsView(room: room) }
    case .skills:
      if let room { SkillsSettingsView(room: room) }
    case .computers:
      if let room { ComputersSettingsView(room: room) }
    case .phone:
      if let room { PhoneSettingsView(room: room) }
    case .usage:
      if let room { UsageSettingsView(room: room) }
    case .doctor:
      if let room { DoctorView(room: room) }
    case .notifications:
      if let notifications, let cookie = store.sessionCookie() {
        NotificationSettingsView(notifications: notifications, profile: profile, cookie: cookie) { [store, profile] in
          store.sessionEnded(for: profile)
        }
      }
    case .safety:
      if let room { SettingsPlaceView(place: .safety, room: room) }
    case .secrets:
      if let room { SettingsPlaceView(place: .secrets, room: room) }
    case .services:
      if let room { OutsideServicesView(room: room) }
    case .advanced:
      if let room { AdvancedSettingsView(room: room) }
    case .whatsNew:
      if let notes = SettingsView.whatsNew { WhatsNewView(notes: notes) }
    case .acknowledgements:
      AcknowledgementsView()
    }
  }
}
