import BotroomCore
import BotroomDesign
import SwiftUI

struct AppConnectionsView: View {
  let room: RoomStore
  @State private var browser = BrowserSignIn()
  @State private var choosing: GoogleChoice?
  @State private var opening: URL?
  @State private var removing: Removal?
  @State private var search = ""
  @Environment(\.scenePhase) private var scenePhase

  private var store: AppConnectionsStore { room.services.apps }
  private var page: ServicePage<AppConnections> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  struct GoogleChoice: Identifiable {
    let app: ConnectedApp
    let connection: AppConnection?
    var id: String { connection?.id ?? app.id }
  }
  struct Removal: Identifiable {
    let app: ConnectedApp
    let connection: AppConnection
    var id: String { connection.id }
  }

  var body: some View {
    Form {
      if let value = store.value {
        Section {
          Text(value.notice).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("settings.apps.notice")
          ServiceOutcome(page: page, keys: [AppConnectionsStore.Key.check])
          if let notice = store.notice { Text(notice).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("settings.apps.said") }
        }
        ServicePageProblem(page: page)
        Section {
          TextField("Search apps…", text: $search)
            .textFieldStyle(.roundedBorder)
            .accessibilityIdentifier("settings.apps.search")
        }
        ForEach(filteredApps(value.apps)) { app in section(app, value) }
        Section {} footer: {
          ModelsFootnote(lines: [.init(text: AppConnectionsStore.bounds)])
        }
      } else {
        Section("Your apps") { ServiceLoad(page: page, title: "Your apps", failed: "Your apps could not load.") }
        ServicePageProblem(page: page)
      }
    }
    .formStyle(.grouped)
    .navigationTitle("App connections")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { await page.watch() }
    .onDisappear { browser.close() }
    .onChange(of: scenePhase) { _, phase in if phase == .active, !browser.isOpen { checkIfWaiting() } }
    .onChange(of: store.value?.isWaiting) { _, waiting in if waiting == false { browser.close() } }
    .sheet(item: $choosing, onDismiss: {
      guard let url = opening else { return }
      opening = nil
      open(url)
    }) { choice in
      GoogleServicesSheet(store: store, choice: choice) { url in
        opening = url
        choosing = nil
      }
    }
    .alert(removing.map { $0.app.removeTitle($0.connection) } ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { removal in
      Button("Keep connected", role: .cancel) {}
      Button("Remove account", role: .destructive) { Task { await store.remove(removal.connection) } }
    } message: { Text($0.app.removeMessage) }
  }

  private func section(_ app: ConnectedApp, _ value: AppConnections) -> some View {
    Section(app.title) {
      if app.connections.isEmpty { Text("Not connected").foregroundStyle(Palette.muted) }
      ForEach(app.connections) { account(app, $0, value) }
      if app.canConnect {
        let connecting = page.pending == AppConnectionsStore.Key.connect(app.id)
        ServiceActions {
          Button(connecting ? "Opening…" : app.connectWords) {
            if app.isGoogle {
              Task { if let url = await store.connect(app, services: Set(GoogleService.allCases)) { open(url) } }
            } else {
              Task { if let url = await store.connect(app) { open(url) } }
            }
          }
            .disabled(!idle || !value.available)
            .accessibilityIdentifier("settings.apps.connect.\(app.id)")
          if app.isGoogle {
            Button("Choose services") { choosing = GoogleChoice(app: app, connection: nil) }
              .disabled(!idle || !value.available)
              .accessibilityIdentifier("settings.apps.choose.\(app.id)")
          }
        }
        ServiceOutcome(page: page, keys: [AppConnectionsStore.Key.connect(app.id)])
      }
    }
  }

  @ViewBuilder private func account(_ app: ConnectedApp, _ connection: AppConnection, _ value: AppConnections) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(app.title(of: connection)).font(.body.weight(.medium)).foregroundStyle(Palette.foreground)
      ForEach(
        [app.noAddress(connection), connection.startedWords(), app.status(of: connection), connection.accessWords].compactMap { $0 }
          + app.permissionLines(for: connection),
        id: \.self
      ) {
        Text($0).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("settings.apps.account.\(connection.id)")
    if !connection.isDescribed {
      Text("The app can’t show everything about this account.").font(.footnote).foregroundStyle(Palette.muted)
      WebLink(words: "Open it on the web", url: room.profile.address.url("/?settings=app-connections&from=app"))
    } else {
      if let link = store.link(for: connection) {
        ServiceActions {
          Button("Continue to sign-in") { open(link) }.disabled(browser.isOpen).accessibilityIdentifier("settings.apps.continue.\(connection.id)")
        }
      }
      let reconnecting = page.pending == AppConnectionsStore.Key.reconnect(connection.id)
      let cancelling = page.pending == AppConnectionsStore.Key.cancel(connection.id)
      let removingNow = page.pending == AppConnectionsStore.Key.remove(connection.id)
      ServiceActions {
        if connection.isSigningIn {
          Button(page.pending == AppConnectionsStore.Key.check ? "Checking…" : "I’ve signed in") { check() }.disabled(!idle || !value.available)
            .accessibilityIdentifier("settings.apps.check.\(connection.id)")
          if store.link(for: connection) == nil && app.canConnect {
            Button(reconnecting ? "Opening…" : "Restart sign-in") {
              if app.isGoogle { choosing = GoogleChoice(app: app, connection: connection) }
              else { Task { if let url = await store.reconnect(connection, in: app) { open(url) } } }
            }
            .disabled(!idle || !value.available)
            .accessibilityIdentifier("settings.apps.restart.\(connection.id)")
          }
          Button(cancelling ? "Cancelling…" : (connection.isPending ? "Cancel" : "Cancel sign-in")) { Task { await store.cancel(connection) } }.disabled(!idle)
            .accessibilityIdentifier("settings.apps.cancel.\(connection.id)")
        }
        if app.canReconnect(connection) {
          let label = app.reconnectLabel(for: connection)
          Button(reconnecting ? "Opening…" : label) {
            if app.isGoogle { choosing = GoogleChoice(app: app, connection: connection) }
            else { Task { if let url = await store.reconnect(connection, in: app) { open(url) } } }
          }
          .disabled(!idle || !value.available)
          .accessibilityLabel("\(label) \(connection.label)")
          .accessibilityIdentifier("settings.apps.manage.\(connection.id)")
        }
        if !connection.isPending {
          Button(removingNow ? "Removing…" : "Remove", role: .destructive) { removing = Removal(app: app, connection: connection) }.disabled(!idle)
            .accessibilityLabel("Remove \(connection.label)")
            .accessibilityIdentifier("settings.apps.remove.\(connection.id)")
        }
      }
      if connection.isReady, !connection.isSigningIn, let manageURL = app.manageURL {
        WebLink(words: "Manage on \(app.name)", url: manageURL)
          .accessibilityIdentifier("settings.apps.provider.\(connection.id)")
      }
    }
    ServiceOutcome(page: page, keys: [AppConnectionsStore.Key.reconnect(connection.id), AppConnectionsStore.Key.cancel(connection.id), AppConnectionsStore.Key.remove(connection.id)])
  }

  private func open(_ url: URL) { browser.open(url, closed: checkIfWaiting) }

  private func checkIfWaiting() {
    guard let value = store.value, value.isWaiting, value.available else { return }
    check()
  }

  private func check() { Task { await store.check() } }

  private func filteredApps(_ apps: [ConnectedApp]) -> [ConnectedApp] {
    let needle = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !needle.isEmpty else { return apps }
    return apps.filter { app in
      app.name.lowercased().contains(needle)
        || app.id.lowercased().contains(needle)
        || app.connections.contains { $0.label.lowercased().contains(needle) }
    }
  }
}

struct GoogleServicesSheet: View {
  let store: AppConnectionsStore
  let choice: AppConnectionsView.GoogleChoice
  let done: (URL?) -> Void
  @State private var chosen: Set<GoogleService>
  @State private var sending = false

  private var key: String { choice.connection.map { AppConnectionsStore.Key.reconnect($0.id) } ?? AppConnectionsStore.Key.connect(choice.app.id) }

  init(store: AppConnectionsStore, choice: AppConnectionsView.GoogleChoice, done: @escaping (URL?) -> Void) {
    self.store = store
    self.choice = choice
    self.done = done
    _chosen = State(initialValue: choice.connection?.services ?? Set(GoogleService.allCases))
  }

  var body: some View {
    ProfileFormSheet(title: "Choose Google services", description: AppConnectionsStore.servicesHelp, confirm: "Continue to Google", busy: sending ? "Opening…" : nil,
                     ready: !chosen.isEmpty && store.page.canChange, problem: store.page.error(for: key), identifier: "settings.apps.google.continue", run: send) {
      VStack(alignment: .leading, spacing: 14) {
        ForEach(GoogleService.allCases) { service in
          Toggle(isOn: Binding(get: { chosen.contains(service) }, set: { if $0 { chosen.insert(service) } else { chosen.remove(service) } })) {
            ServiceWords(title: service.label, help: service.help)
          }
          .toggleStyle(BotroomSwitchToggleStyle())
          .accessibilityIdentifier("settings.apps.google.\(service.rawValue)")
        }
      }
    }
    .onDisappear { store.page.forget(key) }
  }

  private func send() {
    sending = true
    Task {
      let url = if let connection = choice.connection { await store.reconnect(connection, in: choice.app, services: chosen) } else { await store.connect(choice.app, services: chosen) }
      sending = false
      if url != nil || store.page.error(for: key) == nil { done(url) }
    }
  }
}
