import BotroomCore
import BotroomDesign
import SwiftUI

struct PaletteAction: Identifiable {
  let id: String
  let label: String
  var keywords: [String] = []
  let symbol: String
  var run: () -> Void = {}
  var perform: (@MainActor () async -> String?)? = nil
  var done: String? = nil

  @MainActor func matches(_ query: String) -> Bool { SearchTerms.matchesAll(([label] + keywords).joined(separator: "\n"), query: query) }
}

struct PaletteCommands {
  let room: RoomStore
  let openBot: String?
  let dark: Bool
  let newBot: () -> Void
  let settings: () -> Void
  let place: (SettingsPlace) -> Void
  let panel: () -> Void
  let theme: () -> Void
  var shortcuts: (() -> Void)? = nil
  #if os(macOS)
  var macSettings: MacSettingsSelection?
  var canShowNotifications: () -> Bool = { false }
  #endif

  private struct Section { let place: SettingsPlace; let label: String; var keywords: [String] = [] }

  private static let sections: [Section] = [
    Section(place: .services, label: "General → Services & technology", keywords: ["dpa", "data processing", "privacy", "third party", "processors", "vendors", "open source", "licence", "license", "built with"]),
    Section(place: .advanced, label: "General → Advanced", keywords: ["activity", "log", "diagnostics", "live updates", "approval numbers", "api token", "tokens", "script"]),
    Section(place: .about, label: "About you", keywords: ["memory", "memories", "personal", "remember", "facts", "me"]),
    Section(place: .people, label: "People", keywords: ["contacts", "family", "friends", "colleagues", "relationships", "aliases"]),
    Section(place: .models, label: "Models", keywords: ["chatgpt", "openrouter", "api key", "ollama", "providers", "fallback", "background", "default model"]),
    Section(place: .tools, label: "Tools", keywords: ["integrations", "connectors", "keep pages", "expiry", "to do"]),
    Section(place: .appConnections, label: "Tools → App connections", keywords: ["connect apps", "app permissions", "gmail", "google", "calendar", "drive", "sheets", "docs", "github", "accounts", "integrations", "composio"]),
    Section(place: .voice, label: "Tools → Voice", keywords: ["microphone", "dictation", "live voice calls", "speech", "read aloud", "speak", "tts", "stt", "groq", "deepgram", "api key"]),
    Section(place: .phone, label: "Tools → Phone", keywords: ["outbound calls", "agentphone", "vapi", "twilio", "caller id", "takeover", "listen"]),
    Section(place: .webSearch, label: "Tools → Web search", keywords: ["search", "internet", "tavily", "api key", "sources", "browse"]),
    Section(place: .homeAssistant, label: "Tools → Home Assistant", keywords: ["home", "lights", "smart home", "devices", "token", "switch"]),
    Section(place: .appleHealth, label: "Tools → Apple Health", keywords: ["sleep", "hrv", "readiness", "workouts", "apple watch", "fitbit"]),
    Section(place: .whatsapp, label: "Tools → WhatsApp", keywords: ["whatsapp", "messages", "qr", "linked devices", "sim"]),
    Section(place: .jobSearch, label: "Tools → Job search", keywords: ["firecrawl", "jobs", "roles", "hiring", "api key"]),
    Section(place: .skills, label: "Tools → Skills", keywords: ["instructions", "import"]),
    Section(place: .computers, label: "Computers", keywords: ["coding agents", "codex", "claude code", "pairing", "paired", "worker", "mac", "macbook", "linux", "cli", "local tools"]),
    Section(place: .safety, label: "Safety", keywords: ["permissions", "trust", "rules", "approvals", "grants", "allowed", "revoke", "audit", "allow", "auto-review", "file access"]),
    Section(place: .secrets, label: "Safety → Keys and passwords", keywords: ["secrets", "password", "api key", "token", "credential", "vault"]),
    Section(place: .usage, label: "Usage & limits", keywords: ["usage & costs", "spending", "billing", "cost", "tokens", "budgets", "limits"]),
  ]

  @MainActor var actions: [PaletteAction] {
    let nerd = room.viewSettings.selected
    var actions = [PaletteAction(id: "new-bot", label: "New bot", keywords: ["create", "add"], symbol: "square.and.pencil") { newBot() }]
    actions += callActions
    actions += dreams
    if room.attention.canMarkAllRead(groups: room.groups.summaries) {
      actions.append(PaletteAction(id: "mark-all-read", label: Copy.markAllRead, keywords: ["unread", "replies", "clear"], symbol: "checkmark.circle") {
        Task { await room.attention.markAllRead(groups: room.groups.summaries) }
      })
    }
    if room.services.workspace?.doctor != nil {
      actions.append(PaletteAction(id: "doctor", label: "Open doctor", keywords: ["retry", "failed", "heal", "logs", "audit"], symbol: "stethoscope") { place(.doctor) })
    }
    var settingsActions = rootSettingsActions
    settingsActions += Self.sections.map { section in
      PaletteAction(id: "settings-\(section.place.rawValue)", label: "Open Settings → \(section.label)", keywords: ["preferences"] + section.keywords, symbol: "gearshape") { place(section.place) }
    }
    let query = room.search.query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if let index = settingsActions.firstIndex(where: { $0.label.lowercased().hasSuffix(" → " + query) }) {
      let match = settingsActions.remove(at: index)
      settingsActions.insert(match, at: 0)
    }
    actions += settingsActions
    if openBot != nil {
      actions.append(PaletteAction(id: "panel", label: "Toggle bot panel", keywords: ["details", "memory", "library", "computer"], symbol: "sidebar.right") { panel() })
    }
    if room.viewSettings.canChange {
      actions.append(PaletteAction(id: "nerd-view", label: nerd ? "Turn off Nerd view" : "Turn on Nerd view",
                                   keywords: ["steps", "details", "cost", "model", "technical", "how"], symbol: "list.bullet.rectangle") {
        Task { await room.viewSettings.set(!nerd) }
      })
    }
    actions.append(PaletteAction(id: "theme", label: "Toggle theme", keywords: ["dark", "light", "appearance"], symbol: dark ? "sun.max" : "moon") { theme() })
    if let shortcuts {
      actions.append(PaletteAction(id: "shortcuts", label: "Keyboard shortcuts", keywords: ["keys", "help"], symbol: "keyboard") { shortcuts() })
    }
    return actions
  }

  @MainActor private var rootSettingsActions: [PaletteAction] {
    let account = ["preferences", "profile", "passkeys", "devices", "household", "sign in", "sign-in", "server", "address", "connection", "tailscale", "sign out"]
    var appearance = ["appearance", "accent", "reduce motion", "theme", "dark mode", "light mode", "nerd view"]
    let notifications = ["Phone calls on iPhone", "ring my iPhone", "urgent alerts", "notifications"]
    let general = ["preferences", "timezone", "time zone"]
    #if os(macOS)
    if let macSettings {
      appearance += ["conversation text size", "haptics", "color scheme", "work summary"]
      let query = room.search.query.lowercased().split(whereSeparator: \.isWhitespace)
        .filter { !["open", "settings", "preferences", "general"].contains($0) }.joined(separator: " ")
      let tab: MacSettingsSelection.Tab
      if !query.isEmpty && SearchTerms.matchesAll(appearance.joined(separator: " "), query: query) {
        tab = .appearance
      } else if !query.isEmpty && SearchTerms.matchesAll(notifications.joined(separator: " "), query: query) && canShowNotifications() {
        tab = .notifications
      } else {
        tab = .general
      }
      let detail = query.contains("passkey") ? "Passkeys" : "Account"
      return [
        PaletteAction(id: "settings-account", label: "Open Settings → General (\(detail))",
                      keywords: account + ["account"], symbol: "gearshape") { macSettings.tab = .general; settings() },
        PaletteAction(id: "settings-general", label: "Open Settings → \(tab.rawValue)",
                      keywords: general + ["general"] + appearance + notifications, symbol: "gearshape") { macSettings.tab = tab; settings() },
      ]
    }
    #endif
    return [
      PaletteAction(id: "settings-account", label: "Open Settings → Account", keywords: account, symbol: "gearshape") { settings() },
      PaletteAction(id: "settings-general", label: "Open Settings → General", keywords: general + appearance + notifications, symbol: "gearshape") { settings() },
    ]
  }

  @MainActor private var dreams: [PaletteAction] {
    let targets = SearchTerms(room.search.query).isEmpty ? room.bots.filter { $0.id == openBot } : room.bots
    var actions = targets.compactMap { bot -> PaletteAction? in
      guard room.chatIds[bot.id] != nil else { return nil }
      return PaletteAction(id: "dream:\(bot.id)", label: "Dream now (\(bot.name))", keywords: ["dreaming", "memory"], symbol: "moon.stars",
                           perform: { await room.startDream(botId: bot.id) }, done: "\(bot.name) is dreaming")
    }
    guard !room.bots.isEmpty else { return actions }
    if let run = room.dreamAllRun, run.active {
      actions.append(PaletteAction(id: "dream-all", label: "Stop dreaming all bots", keywords: ["dreaming", "memory", "every"], symbol: "moon.stars",
                                   perform: { await room.stopDreamAll(runId: run.id) }, done: "Stopped dreaming"))
    } else {
      actions.append(PaletteAction(id: "dream-all", label: "Dream all bots", keywords: ["dreaming", "memory", "every", "nightly"], symbol: "moon.stars",
                                   perform: { await room.startDreamAll() }, done: "All bots are dreaming"))
    }
    return actions
  }

  @MainActor private var callActions: [PaletteAction] {
    guard let calls = CallCoordinator.installed else { return [] }
    if calls.isCallActive {
      let name = calls.activeBotName ?? "bot"
      return [
        PaletteAction(id: "call-end", label: "End call with \(name)", keywords: ["call", "phone", "hang up", "voice"], symbol: "phone.down.fill") {
          calls.endCall()
        },
      ]
    }
    let targets = SearchTerms(room.search.query).isEmpty ? room.rosterBots.filter { $0.id == openBot } : room.rosterBots
    return targets.map { bot in
      PaletteAction(id: "call:\(bot.id)", label: "Call \(bot.name)", keywords: ["call", "phone", "voice", "ring"], symbol: "phone.fill") {
        Task { _ = await calls.startOutgoingCall(botId: bot.id, botName: bot.name, chatId: room.chatIds[bot.id]) }
      }
    }
  }
}
