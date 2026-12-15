import BotroomCore
import BotroomDesign
import SwiftUI

struct AccessTokensSection: View {
  let room: RoomStore
  let isRevoking: Bool
  let make: () -> Void
  let revoke: (AccessToken) -> Void

  private var store: AccessTokensStore { room.services.tokens }
  private var page: ServicePage<[AccessToken]> { store.page }
  private var names: [String: String] { Dictionary(room.bots.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first }) }

  var body: some View {
    Section {
      if let tokens = page.value {
        if tokens.isEmpty { ServiceWords(title: "No tokens yet", help: AccessTokensStore.empty) }
        ForEach(tokens) { token in
          ServiceWords(title: token.name, help: token.line(names)).accessibilityIdentifier("settings.tokens.\(token.name)")
          ServiceActions {
            Button(page.pending == AccessTokensStore.revokeKey(token.id) ? "Revoking…" : "Revoke", role: .destructive) { revoke(token) }
              .disabled(!page.canChange || page.pending != nil)
              .accessibilityLabel("Revoke \(token.name)")
              .accessibilityIdentifier("settings.tokens.revoke.\(token.name)")
          }
          if !isRevoking { ServiceProblem(message: store.revokeProblem(token)) }
        }
        if let lost = store.lostName { ServiceProblem(message: AccessTokensStore.lostWords(lost)) }
        if store.mustCheck { Button("Check again") { Task { await store.checkAgain() } }.disabled(page.busy).accessibilityIdentifier("settings.tokens.check") }
        ServiceActions {
          Button("New token") { store.forgetLost(); make() }.disabled(!page.canChange || store.mustCheck).accessibilityIdentifier("settings.tokens.new")
        }
      } else {
        ServiceLoad(page: page, title: "Tokens", failed: "Couldn’t load your tokens")
      }
    } header: {
      Text("Tokens")
    }
  }
}

struct NewTokenSheet: View {
  let room: RoomStore
  @State private var step = Step.checking
  @State private var token = NewAccessToken()
  @State private var entry = SecretEntry()
  @State private var session = FreshSession()
  @State private var sheet = PasskeySheet()
  @State private var working = false
  @State private var copied = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase

  enum Step { case checking, signIn, form, made(ShownOnceToken) }

  private var store: AccessTokensStore { room.services.tokens }
  private var bots: [String] { room.bots.map(\.id) }

  var body: some View {
    NavigationStack {
      Form { content }
        .formStyle(.grouped)
        .navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        #endif
        .toolbar {
          if case .made = step {
            ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("settings.token.done") }
          } else {
            ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() }.disabled(working) }
          }
        }
    }
    .foregroundStyle(Palette.foreground)
    .modifier(SecretVisit(entry: entry))
    .interactiveDismissDisabled(working)
    .task {
      if case .checking = step { step = await store.signedInRecently() ? .form : .signIn }
    }
    .onDisappear { [session, store, sheet] in sheet.close(); Task { await store.end(session) } }
    #if os(macOS)
    .frame(width: 460, height: 520)
    #else
    .presentationBackground(Palette.background)
    #endif
  }

  private var title: String {
    switch step {
    case .checking, .form: "New token"
    case .signIn: "Sign in again"
    case .made(let made): made.name
    }
  }

  @ViewBuilder private var content: some View {
    switch step {
    case .checking: Section { ServiceWords(title: "New token", help: "Checking…") }
    case .signIn: signIn
    case .form: form
    case .made(let made): shown(made)
    }
  }

  private var signIn: some View {
    Section {
      ServiceKeyField(label: "Password", entry: entry, field: "password").onSubmit(goSignIn)
      ServiceActions {
        Button("Use a passkey", action: goPasskey).disabled(working).accessibilityIdentifier("settings.token.passkey")
        Button(working ? "Signing in…" : "Sign in", action: goSignIn).disabled(working || entry["password"].isEmpty).accessibilityIdentifier("settings.token.signIn")
      }
      ServiceProblem(message: problem)
    } header: {
      Text("Sign in again to make a token")
    } footer: {
      ModelsFootnote(lines: [.init(text: AccessTokensStore.signInHelp)])
    }
  }

  @ViewBuilder private var form: some View {
    Section {
      ServiceTextField(label: "Name", text: $token.name, placeholder: "My script", limit: NewAccessToken.nameLimit, id: "tokenName")
      Picker("What it can do", selection: $token.scope) { ForEach(NewAccessToken.Scope.allCases) { Text($0.label).tag($0) } }
        .pickerStyle(.menu)
        .accessibilityIdentifier("settings.token.scope")
      Picker("Lasts", selection: $token.days) { ForEach(NewAccessToken.days, id: \.value) { Text($0.label).tag($0.value) } }
        .pickerStyle(.menu)
        .accessibilityLabel("How long it lasts")
    }
    Section {
      Toggle(isOn: $token.allBots) { ServiceWords(title: "All your bots", help: "Including bots you make later") }.accessibilityIdentifier("settings.token.allBots")
      if room.bots.isEmpty { Text("You have no bots yet.").font(.footnote).foregroundStyle(Palette.muted) }
      ForEach(room.bots) { bot in
        Toggle(isOn: Binding(get: { token.allBots || token.chosen.contains(bot.id) }, set: { if $0 { token.chosen.insert(bot.id) } else { token.chosen.remove(bot.id) } })) {
          HStack(spacing: 10) { RosterFace(bot: bot, size: 24); Text(bot.name) }
        }
        .disabled(token.allBots)
        .accessibilityIdentifier("settings.token.bot.\(bot.id)")
      }
      if !token.allBots, token.chosen.isEmpty, !room.bots.isEmpty { Text("Choose a bot, or switch on all your bots.").font(.footnote).foregroundStyle(Palette.muted) }
    } header: {
      Text("Bots it can use")
    }
    Section {
      ServiceProblem(message: problem)
      ServiceActions {
        Button(working ? "Making…" : "Make token", action: make).disabled(working || !token.isReady(bots) || store.mustCheck).accessibilityIdentifier("settings.token.make")
      }
    } footer: {
      ModelsFootnote(lines: [.init(text: AccessTokensStore.empty)])
    }
  }

  private func shown(_ made: ShownOnceToken) -> some View {
    Section {
      if hides {
        Text("Hidden while the app is not in front.").font(.footnote).foregroundStyle(Palette.muted)
      } else {
        Text(made.reveal()).font(.footnote.monospaced()).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
          .privacySensitive()
          .accessibilityLabel("Token value")
          .accessibilityIdentifier("settings.token.value")
      }
      ServiceActions { Button(copied ? "Copied" : "Copy token") { if MessagePasteboard.copy(made.reveal()) { copied = true } }.accessibilityIdentifier("settings.token.copy") }
    } header: {
      Text("\(made.name) is ready")
    } footer: {
      ModelsFootnote(lines: [.init(text: AccessTokensStore.shownOnce)])
    }
  }

  private var hides: Bool {
    #if os(iOS)
    scenePhase != .active
    #else
    false
    #endif
  }

  private func goSignIn() {
    guard !working, !entry["password"].isEmpty else { return }
    working = true
    problem = nil
    Task {
      problem = await store.signIn(room.profile.account, entry: entry, session: session)
      working = false
      if problem == nil { step = .form }
    }
  }

  private func goPasskey() {
    guard !working else { return }
    working = true
    problem = nil
    Task {
      let handoff = PasskeyHandoff()
      switch await sheet.run(handoff, on: room.profile.address) {
      case .cancelled: break
      case .refused(let message): problem = message
      case .signedIn(let code):
        problem = await store.signIn(room.profile.account, code: code, handoff: handoff, session: session)
        if problem == nil { step = .form }
      }
      working = false
    }
  }

  private func make() {
    working = true
    problem = nil
    Task {
      let result = await store.make(token, bots: bots, session: session)
      working = false
      switch result {
      case .made(let made):
        step = .made(made)
        await store.end(session)
      case .signInAgain: step = .signIn
      case .failed(let message): problem = message
      case .dropped: if store.lostName != nil { dismiss() }
      }
    }
  }
}
