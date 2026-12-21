import BotroomCore
import BotroomDesign
import SwiftUI

enum SettingsPlace: String, CaseIterable, Identifiable {
  case about, people, models, tools, voice, phone, usage, safety, secrets
  case webSearch = "web-search"
  case homeAssistant = "home-assistant"
  case appleHealth = "apple-health"
  case whatsapp = "whatsapp"
  case jobSearch = "job-search"
  case appConnections = "app-connections"
  case skills, computers, services, advanced, doctor

  var id: String { rawValue }

  func url(_ address: BotroomAddress) -> URL { address.url(path) }

  init?(_ url: URL, at address: BotroomAddress) {
    guard let found = Self.allCases.first(where: { $0.url(address) == url }) else { return nil }
    self = found
  }

  var path: String { self == .doctor ? "/doctor" : "/?settings=\(rawValue)" }
}

struct SettingsPlaceView: View {
  let place: SettingsPlace
  let room: RoomStore

  var body: some View {
    content
      .safeAreaInset(edge: .top, spacing: 0) { ConnectionLine(room: room) }
  }

  @ViewBuilder private var content: some View {
    switch place {
    case .about: AboutYouView(settings: room.aboutYou, bots: room.bots, address: room.profile.address)
    case .people: PeopleView(room: room)
    case .models: ModelsSettingsView(room: room)
    case .tools: ToolsSettingsView(room: room)
    case .voice: VoicePreferencesView(room: room)
    case .phone: PhoneSettingsView(room: room)
    case .usage: UsageSettingsView(room: room)
    case .safety: SafetyView(center: room.safety, address: room.profile.address, nerd: room.viewSettings.selected)
    case .secrets: SecretsView(vault: room.safety.vault, policy: room.safety.policy, address: room.profile.address)
    case .webSearch: WebSearchSettingsView(room: room)
    case .homeAssistant: HomeAssistantSettingsView(room: room)
    case .appleHealth: AppleHealthSettingsView(room: room)
    case .whatsapp: WhatsAppSettingsView(room: room)
    case .jobSearch: JobSearchSettingsView(room: room)
    case .appConnections: AppConnectionsView(room: room)
    case .skills: SkillsSettingsView(room: room)
    case .computers: ComputersSettingsView(room: room)
    case .services: OutsideServicesView(room: room)
    case .advanced: AdvancedSettingsView(room: room)
    case .doctor: DoctorView(room: room)
    }
  }
}

@MainActor @Observable
final class SettingsRoute {
  var place: SettingsPlace?
}

struct SettingsLinks: ViewModifier {
  let room: RoomStore
  @Bindable var route: SettingsRoute
  @Environment(\.openURL) private var openURL

  func body(content: Content) -> some View {
    content
      .environment(route)
      .environment(\.openURL, OpenURLAction { url in
        if let found = SettingsPlace(url, at: room.profile.address) { route.place = found } else { openURL(url) }
        return .handled
      })
      .sheet(item: $route.place) { place in
        NavigationStack {
          SettingsPlaceView(place: place, room: room)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { route.place = nil }.accessibilityIdentifier("settings.place.done") } }
        }
        .foregroundStyle(Palette.foreground)
        #if os(macOS)
        .frame(width: 460, height: 520)
        #else
        .presentationBackground(Palette.background)
        #endif
      }
  }
}

private struct OwnSettingsLinks: ViewModifier {
  let room: RoomStore
  @State private var route = SettingsRoute()

  func body(content: Content) -> some View { content.modifier(SettingsLinks(room: room, route: route)) }
}

struct SettingsLinkRouter: ViewModifier {
  let room: RoomStore
  let route: SettingsRoute
  let openSettings: ((SettingsPlace) -> Void)?
  @Environment(\.openURL) private var openURL

  func body(content: Content) -> some View {
    if let openSettings {
      content.environment(\.openURL, OpenURLAction { url in
        if let found = SettingsPlace(url, at: room.profile.address) { openSettings(found) } else { openURL(url) }
        return .handled
      })
    } else {
      content.opensSettings(room, route: route)
    }
  }
}

extension View {
  func opensTheWeb() -> some View { environment(\.openURL, OpenURLAction { _ in .systemAction }) }
  func opensSettings(_ room: RoomStore) -> some View { modifier(OwnSettingsLinks(room: room)) }
  func opensSettings(_ room: RoomStore, route: SettingsRoute) -> some View { modifier(SettingsLinks(room: room, route: route)) }
}
