import BotroomCore
import BotroomDesign
import SwiftUI

struct ToolsSettingsView: View {
  let room: RoomStore

  private var services: RoomServices { room.services }
  private var store: ToolsStore { services.tools }
  private var workspace: ServicePage<ServicesWorkspace> { store.workspace }

  var body: some View {
    Form {
      Section("Set up here") {
        ToolScreenRow(title: "Google", help: "Calendar, Drive, Sheets and Docs. Bots use App connections first. A paired computer can handle reads when the app connection is unavailable.\n\(store.googleOnComputers)\n\(store.googleApps)") { AppConnectionsView(room: room) }
          .accessibilityIdentifier("settings.tools.google")
        ToolScreenRow(title: "App connections", help: "Connect your Google and GitHub accounts for your own bots.") { AppConnectionsView(room: room) }
          .accessibilityIdentifier("settings.tools.apps")
        ToolRow(title: "Web search", status: services.webSearch.value?.tool, page: services.webSearch.page) { WebSearchSettingsView(room: room) }
          .accessibilityIdentifier("settings.tools.webSearch")
        ToolRow(title: "Voice", status: room.voicePreferences.value?.tool, page: room.voicePreferences.page) { VoicePreferencesView(room: room) }
          .accessibilityIdentifier("settings.voice")
        ToolRow(title: "Home Assistant", status: services.homeAssistant.value?.tool, page: services.homeAssistant.page) { HomeAssistantSettingsView(room: room) }
          .accessibilityIdentifier("settings.tools.homeAssistant")
        ToolRow(title: "Apple Health", status: services.appleHealth.value?.tool, page: services.appleHealth.page) { AppleHealthSettingsView(room: room) }
          .accessibilityIdentifier("settings.tools.appleHealth")
        ToolRow(title: "WhatsApp", status: services.whatsApp.value?.tool, page: services.whatsApp.page) { WhatsAppSettingsView(room: room) }
          .accessibilityIdentifier("settings.tools.whatsapp")
        ToolRow(title: "Job search", status: services.jobSearch.value?.tool(household: services.workspace?.jobSearchUsesHouseholdKey ?? false), page: services.jobSearch.page) { JobSearchSettingsView(room: room) }
          .accessibilityIdentifier("settings.tools.jobSearch")
        ToolScreenRow(title: "Skills", help: "Instructions bots follow for a kind of task, and the ones you wrote.") { SkillsSettingsView(room: room) }
          .accessibilityIdentifier("settings.tools.skills")
      }
      PageExpirySection(room: room)
      computers
      ServicePageProblem(page: workspace)
    }
    .formStyle(.grouped)
    .navigationTitle("Tools")
    .task { await workspace.watch() }
    .task { await store.google.watch() }
    .task { await store.pages.watch() }
    .task { await services.webSearch.page.watch() }
    .task { await services.homeAssistant.page.watch() }
    .task { await services.appleHealth.page.watch() }
    .task { await services.whatsApp.page.watch() }
    .task { await services.jobSearch.page.watch() }
    .task { await room.voicePreferences.page.watch() }
  }

  private var computers: some View {
    Section("On your computers") {
      if let value = workspace.value {
        ForEach(value.localTools) { tool in
          LabeledContent { Text(tool.available ? tool.permissions : "Not installed").font(.footnote).foregroundStyle(Palette.muted) } label: { ServiceWords(title: tool.name, help: tool.description) }
        }
        ForEach(value.computerTools) { computer in
          LabeledContent { Text(computer.value).font(.footnote).foregroundStyle(Palette.muted) } label: { ServiceWords(title: computer.name, help: computer.help) }
        }
        ForEach(value.checkAccounts) { ConnectorCheckRow(account: $0, store: store) }
        if value.localTools.isEmpty, value.computerTools.isEmpty { Text("No tools on your computers yet").foregroundStyle(Palette.muted) }
      } else {
        ServiceLoad(page: workspace, title: "On your computers", failed: "Couldn’t load your tools")
      }
      ToolScreenRow(title: "Set up on a computer", help: "Turning a tool on, sign-in and access stay beside the computer that runs it.") { ComputersSettingsView(room: room) }
        .accessibilityIdentifier("settings.tools.computers")
    }
  }
}

private struct ToolRow<Value: Sendable, Destination: View>: View {
  let title: String
  let status: ToolStatus?
  let page: ServicePage<Value>
  @ViewBuilder let destination: () -> Destination
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    SettingsPageLink(destination: destination) {
      if size.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 2) { words; value }
      } else {
        HStack(alignment: .firstTextBaseline) { words; Spacer(minLength: 12); value }
      }
    }
    if status == nil, page.pageError != nil {
      Button("Try again") { Task { await page.refresh() } }.disabled(page.busy).accessibilityLabel("Try again. \(title)")
    }
  }

  private var words: some View { ServiceWords(title: title, help: status.map(\.help) ?? (page.pageError == nil ? nil : "Couldn’t check whether it’s set up.")) }

  private var value: some View {
    Text(status?.value ?? (page.pageError == nil ? "Checking…" : "")).font(.footnote).foregroundStyle(Palette.muted).multilineTextAlignment(size.isAccessibilitySize ? .leading : .trailing)
  }
}

private struct ToolScreenRow<Destination: View>: View {
  let title: String
  let help: String
  @ViewBuilder let destination: () -> Destination

  var body: some View {
    SettingsPageLink(destination: destination) { ServiceWords(title: title, help: help).multilineTextAlignment(.leading) }
  }
}

private struct PageExpirySection: View {
  let room: RoomStore

  private var store: ToolsStore { room.services.tools }

  var body: some View {
    Section {
      Picker("Keep pages for", selection: Binding(get: { store.pages.value ?? 0 }, set: { days in Task { await store.keepPages(days, context: room.accountContext) } })) {
        if !ToolsStore.expiryChoices.contains(store.pages.value ?? 0) { Text(store.pages.value == nil ? "Loading…" : "Choose…").tag(store.pages.value ?? 0) }
        ForEach(ToolsStore.expiryChoices, id: \.self) { Text("\($0) days").tag($0) }
      }
      .pickerStyle(.menu)
      .disabled(!store.pages.canChange || store.pages.pending != nil || room.accountContext == nil)
      .accessibilityIdentifier("settings.tools.keepPages")
      ServiceOutcome(page: store.pages, keys: [ToolsStore.expiry])
      ServiceProblem(message: store.pages.pageError)
    } header: {
      Text("Pages")
    } footer: {
      ModelsFootnote(lines: [.init(text: "A page a bot makes is removed this long after its newest version. Keep on a page stops that.")])
    }
  }
}

private struct ConnectorCheckRow: View {
  let account: ServicesWorkspace.CheckAccount
  let store: ToolsStore

  private var key: String { ToolsStore.accountKey(account) }
  private var busy: Bool { !store.workspace.canChange || store.workspace.pending != nil }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ServiceWords(title: account.title, help: (account.problems + ["Dismiss hides this until the problem changes. Bots still can’t use this account on \(account.computer)."]).joined(separator: "\n"))
      ServiceProblem(message: store.workspace.error(for: key)).font(.footnote)
      ServiceActions {
        if let link = account.link.flatMap(ServiceLink.https) { ServiceLinkRow(label: "Open the fix", url: link) }
        if account.checks.contains(where: ToolsStore.recheckable) {
          Button(store.workspace.pending == key ? "Checking…" : "Check again") { Task { await store.recheck(account) } }
            .disabled(busy)
            .accessibilityLabel("Check \(account.email) on \(account.computer) again")
        }
        Button("Dismiss") { Task { await store.dismiss(account) } }
          .disabled(busy)
          .accessibilityLabel("Dismiss the \(account.email) warning on \(account.computer)")
      }
    }
  }
}
