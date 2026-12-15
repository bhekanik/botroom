import BotroomCore
import BotroomDesign
import SwiftUI

struct WelcomeView: View {
  @Bindable var store: AccountStore
  let notice: AccountStore.SignedOutNotice?

  enum Step: Equatable {
    case address
    case signIn(BotroomAddress)
    case setupToken(BotroomAddress)
    case setupBlocked(BotroomAddress, AuthClient.SetupMode?)
    case createAccount(BotroomAddress, lockedEmail: String?, setupToken: String?)
  }

  private enum Field: Hashable { case address, name, email, password, setupToken }

  @State private var step: Step = .address
  @State private var typedAddress = ""
  @State private var name = ""
  @State private var email = ""
  @State private var password = ""
  @State private var setupToken = ""
  @State private var busy = false
  @State private var problem: String?
  @State private var sheet = PasskeySheet()
  #if os(iOS)
  @State private var showQRScanner = false
  #endif
  @FocusState private var focus: Field?

  private var heading: String {
    switch step {
    case .address:
      return Copy.connectHeading
    case .createAccount:
      return "Make yourself at home"
    case .setupToken:
      return "Unlock your workspace"
    case .setupBlocked(_, let mode):
      return Self.setupBlockedCopy(for: mode).heading
    case .signIn:
      return store.lastAddress == nil ? Copy.welcomeFirst : Copy.welcomeHeading
    }
  }

  private var subheading: String {
    switch step {
    case .address:
      if notice == .sessionEnded { return Copy.signedOut }
      #if os(iOS)
      return Copy.connectLineIOS
      #else
      return Copy.connectLine
      #endif
    case .createAccount(_, let lockedEmail, _):
      return lockedEmail == nil
        ? "Create your owner account. This is your private workspace."
        : "Choose your password. This is your private workspace."
    case .setupToken:
      return "Paste the one-time setup code printed by your server installer to create your owner account."
    case .setupBlocked(_, let mode):
      return Self.setupBlockedCopy(for: mode).message
    case .signIn:
      return notice == .sessionEnded ? Copy.signedOut : Copy.welcomeLine
    }
  }

  static func setupBlockedCopy(for mode: AuthClient.SetupMode?) -> (heading: String, message: String) {
    switch mode {
    case .tailscale:
      return (
        "Open from the owner’s Tailscale account",
        "This workspace isn’t set up yet. Open Botroom while signed in to Tailscale as the workspace owner to create the first account, then check again."
      )
    case .local:
      return (
        "Finish setup on the server",
        "This workspace isn’t set up yet. Open Botroom directly on the computer running the server to create the first account, then check again."
      )
    case .disabled:
      return (
        "First-time setup is turned off",
        "This workspace doesn’t have an owner account yet, and setup is disabled on this server. Enable setup on the server first."
      )
    case .token, nil:
      return (
        "Workspace isn’t set up yet",
        "Finish first-time setup on your server or in a browser to create the first account, then check again."
      )
    }
  }

  static func nextStep(for address: BotroomAddress, info: AuthClient.AccessInfo?) -> Step {
    if let info, info.setup {
      return .createAccount(address, lockedEmail: info.setupEmail, setupToken: nil)
    }
    if let info, info.setupRequired {
      if info.setupMode == .token {
        return .setupToken(address)
      }
      return .setupBlocked(address, info.setupMode)
    }
    return .signIn(address)
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 0) {
        Spacer(minLength: topGap)
        WelcomeFace(activity: busy ? .thinking : .idle)
        Text(heading)
          .font(Typography.display)
          .multilineTextAlignment(.center)
          .padding(.top, 20)
        Text(subheading)
          .font(Typography.body)
          .foregroundStyle(Palette.muted)
          .multilineTextAlignment(.center)
          .padding(.top, 6)
        form.padding(.top, 28)
        Spacer(minLength: 40)
      }
      .frame(maxWidth: 380)
      .padding(.horizontal, 24)
      .frame(maxWidth: .infinity)
    }
    .background(Palette.background)
    .scrollDismissesKeyboard(.interactively)
    .onDisappear { sheet.close() }
    .onAppear {
      if let pending = store.consumePendingConnectAddress() {
        typedAddress = pending.originHeader
        Task { await checkAddress() }
      } else if let known = store.lastAddress {
        typedAddress = known.originHeader
        step = .signIn(known)
        #if os(macOS)
        focus = .email
        #endif
      } else {
        step = .address
        #if os(macOS)
        focus = .address
        #endif
      }
    }
    .task {
      guard case .signIn(let known) = step, email.isEmpty, password.isEmpty else { return }
      await applyAccessStatus(known)
    }
    .onChange(of: store.pendingConnectAddress) { _, next in
      guard next != nil, let pending = store.consumePendingConnectAddress() else { return }
      password = ""
      setupToken = ""
      typedAddress = pending.originHeader
      step = .address
      Task { await checkAddress() }
    }
    .onChange(of: problem) { _, next in
      if next != nil { Haptics.play(.error) }
    }
    #if os(iOS)
    .sheet(isPresented: $showQRScanner) {
      ServerQRScannerSheet { payload in
        handleScannedCode(payload)
      }
    }
    #endif
  }

  private var topGap: CGFloat {
    #if os(iOS)
    28
    #else
    56
    #endif
  }

  @ViewBuilder private var form: some View {
    VStack(alignment: .leading, spacing: 12) {
      switch step {
      case .address:
        field(Copy.addressLabel, active: focus == .address) {
          #if os(macOS)
          TextField("botroom.example.com or http://localhost:4310", text: $typedAddress)
            .textContentType(.URL)
            .autocorrectionDisabled()
            .focused($focus, equals: .address)
            .accessibilityIdentifier("welcome.address")
            .submitLabel(.continue)
            .onSubmit { Task { await checkAddress() } }
          #else
          TextField("botroom.example.com", text: $typedAddress)
            .textContentType(.URL)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .focused($focus, equals: .address)
            .accessibilityIdentifier("welcome.address")
            .submitLabel(.continue)
            .onSubmit { Task { await checkAddress() } }
          #endif
        }
        Text(Copy.addressHint).font(Typography.caption).foregroundStyle(Palette.muted)
        problemLine
        primaryButton(
          Copy.next,
          id: "welcome.continue",
          enabled: !typedAddress.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        ) { await checkAddress() }
        #if os(iOS)
        Button {
          Haptics.play(.tap)
          problem = nil
          showQRScanner = true
        } label: {
          Label(Copy.scanQRCode, systemImage: "qrcode.viewfinder")
            .font(Typography.name)
            .frame(maxWidth: .infinity)
            .frame(minHeight: 46)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.border, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(TactilePressStyle(scale: 0.98, hoverCornerRadius: 12, hoverOpacity: 0.5))
        .foregroundStyle(Palette.foreground)
        .disabled(busy)
        .accessibilityIdentifier("welcome.scanQR")
        #endif
      case .createAccount(let address, let lockedEmail, let token):
        addressHeader(address)
        field("Your name", active: focus == .name) {
          TextField("", text: $name)
            .textContentType(.name)
            .focused($focus, equals: .name)
            .accessibilityIdentifier("welcome.name")
            .submitLabel(.next)
            .onSubmit { focus = lockedEmail == nil ? .email : .password }
        }
        field(Copy.emailLabel, active: focus == .email) {
          TextField("you@example.com", text: $email)
            .textContentType(.username)
            #if os(iOS)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            #endif
            .autocorrectionDisabled()
            .disabled(lockedEmail != nil)
            .focused($focus, equals: .email)
            .accessibilityIdentifier("welcome.email")
            .submitLabel(.next)
            .onSubmit { focus = .password }
        }
        field(Copy.passwordLabel, active: focus == .password) {
          SecureField("", text: $password)
            .textContentType(.newPassword)
            .focused($focus, equals: .password)
            .accessibilityIdentifier("welcome.password")
            .submitLabel(.go)
            .onSubmit { Task { await createAccount(address, setupToken: token) } }
        }
        Text("At least 12 characters.").font(Typography.caption).foregroundStyle(Palette.muted)
        problemLine
        primaryButton(
          "Create account",
          id: "welcome.createAccount",
          enabled: !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && password.count >= 12
        ) { await createAccount(address, setupToken: token) }
      case .setupToken(let address):
        addressHeader(address)
        field("Setup code", active: focus == .setupToken) {
          SecureField("Paste setup code", text: $setupToken)
            .autocorrectionDisabled()
            .focused($focus, equals: .setupToken)
            .accessibilityIdentifier("welcome.setupToken")
            .submitLabel(.continue)
            .onSubmit { Task { await unlockWithToken(address) } }
        }
        Text("Saved in install-summary.txt on your server.")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
        problemLine
        primaryButton(
          Copy.next,
          id: "welcome.setupTokenSubmit",
          enabled: !setupToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        ) {
          await unlockWithToken(address)
        }
      case .setupBlocked(let address, _):
        addressHeader(address)
        problemLine
        primaryButton(Copy.checkAgain, id: "welcome.checkAgain", enabled: true) {
          await recheckAccess(address)
        }
      case .signIn(let address):
        addressHeader(address)
        field(Copy.emailLabel, active: focus == .email) {
          TextField("", text: $email)
            .textContentType(.username)
            #if os(iOS)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            #endif
            .autocorrectionDisabled()
            .focused($focus, equals: .email)
            .accessibilityIdentifier("welcome.email")
            .submitLabel(.next)
            .onSubmit { focus = .password }
        }
        field(Copy.passwordLabel, active: focus == .password) {
          SecureField("", text: $password)
            .textContentType(.password)
            .focused($focus, equals: .password)
            .accessibilityIdentifier("welcome.password")
            .submitLabel(.go)
            .onSubmit { Task { await signIn(address) } }
        }
        problemLine
        primaryButton(Copy.signIn, id: "welcome.signIn", enabled: !email.isEmpty && !password.isEmpty) { await signIn(address) }
        Button {
          Haptics.play(.tap)
          Task { await passkey(address) }
        } label: {
          Text(Copy.signInWithPasskey)
            .font(Typography.name)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .frame(minHeight: 46)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.border, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(TactilePressStyle(scale: 0.98, hoverCornerRadius: 12, hoverOpacity: 0.5))
        .foregroundStyle(Palette.foreground)
        .disabled(busy)
        .accessibilityIdentifier("welcome.passkey")
      }
    }
  }

  private func addressHeader(_ address: BotroomAddress) -> some View {
    HStack(spacing: 10) {
      Image(systemName: "server.rack")
        .font(.footnote)
        .foregroundStyle(Palette.muted)
        .accessibilityHidden(true)
      Text(address.displayHost)
        .font(Typography.meta)
        .foregroundStyle(Palette.foreground)
        .lineLimit(1)
        .truncationMode(.middle)
      Spacer(minLength: 8)
      Button(Copy.change) {
        Haptics.play(.tap)
        typedAddress = address.originHeader
        password = ""
        setupToken = ""
        step = .address
        problem = nil
        focus = .address
      }
      .accessibilityIdentifier("welcome.change")
      .font(Typography.meta.weight(.medium))
      .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 8))
      .foregroundStyle(Palette.primary)
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .background(Palette.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.border, lineWidth: 1))
  }

  @ViewBuilder private var problemLine: some View {
    if let problem {
      Text(problem)
        .font(Typography.meta)
        .foregroundStyle(Palette.destructive)
        .accessibilityIdentifier("welcome.problem")
        .fixedSize(horizontal: false, vertical: true)
        .transition(.opacity)
    }
  }

  private func field<Content: View>(_ label: String, active: Bool, @ViewBuilder content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label).font(Typography.caption).foregroundStyle(Palette.muted)
      content()
        .accessibilityLabel(label)
        .font(Typography.body)
        .foregroundStyle(Palette.foreground)
        .textFieldStyle(.plain)
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
          RoundedRectangle(cornerRadius: 12, style: .continuous)
            .strokeBorder(active ? Palette.foreground.opacity(0.45) : Palette.border, lineWidth: active ? 1.25 : 1)
        )
    }
  }

  private func primaryButton(_ title: String, id: String, enabled: Bool, action: @escaping () async -> Void) -> some View {
    Button {
      Haptics.play(.tap)
      Task { await action() }
    } label: {
      Text(busy ? Copy.oneMoment : title)
        .font(Typography.name)
        .foregroundStyle(enabled && !busy ? Palette.primaryForeground : Palette.muted)
        .frame(maxWidth: .infinity)
        .frame(height: 48)
        .background(enabled && !busy ? Palette.primary : Palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
    .buttonStyle(TactilePressStyle(scale: 0.98))
    .disabled(!enabled || busy)
    .accessibilityIdentifier(id)
    .padding(.top, 8)
  }

  private func handleScannedCode(_ payload: String) {
    switch store.parseScannedServer(payload) {
    case .success(let address):
      typedAddress = address.originHeader
      problem = nil
      Task { await checkAddress() }
    case .failure(let error):
      problem = addressProblemMessage(error)
    }
  }

  private func addressProblemMessage(_ error: BotroomAddress.Problem) -> String {
    switch error {
    case .empty: Copy.addressEmpty
    case .needsHTTPS: Copy.addressNeedsHTTPS
    case .notAnAddress: Copy.addressInvalid
    case .looksLikeEmail: Copy.addressIsEmail
    }
  }

  private func checkAddress() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    problem = nil
    let candidate: String
    if typedAddress.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("botroom://") {
      switch store.parseScannedServer(typedAddress) {
      case .success(let parsed):
        candidate = parsed.originHeader
        typedAddress = parsed.originHeader
      case .failure(let error):
        problem = addressProblemMessage(error)
        return
      }
    } else {
      candidate = typedAddress
    }
    switch await store.checkAddress(candidate) {
    case .ok(let address):
      typedAddress = address.originHeader
      await applyAccessStatus(address)
    case .invalid(let error): problem = addressProblemMessage(error)
    case .notBotroom: problem = Copy.notBotroom
    case .offline: problem = Copy.offline
    case .tlsFailure: problem = Copy.tlsFailure
    case .unreachable: problem = Copy.serverUnreachable
    }
  }

  private func recheckAccess(_ address: BotroomAddress) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    problem = nil
    switch await store.checkAddress(address.originHeader) {
    case .ok(let verified):
      await applyAccessStatus(verified)
    case .invalid(let error): problem = addressProblemMessage(error)
    case .notBotroom: problem = Copy.notBotroom
    case .offline: problem = Copy.offline
    case .tlsFailure: problem = Copy.tlsFailure
    case .unreachable: problem = Copy.serverUnreachable
    }
  }

  private func applyAccessStatus(_ address: BotroomAddress) async {
    let info = await store.accessStatus(address)
    let next = Self.nextStep(for: address, info: info)
    if case .createAccount(_, let lockedEmail, _) = next {
      email = lockedEmail ?? ""
      focus = .name
    } else if case .setupToken = next {
      focus = .setupToken
    } else if case .signIn = next {
      focus = .email
    }
    step = next
  }

  private func unlockWithToken(_ address: BotroomAddress) async {
    let token = setupToken.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !busy, !token.isEmpty else { return }
    busy = true
    defer { busy = false }
    problem = nil
    guard let info = await store.accessStatus(address, setupToken: token), info.setup else {
      problem = "That setup code didn’t work."
      return
    }
    setupToken = ""
    email = info.setupEmail ?? ""
    step = .createAccount(address, lockedEmail: info.setupEmail, setupToken: token)
    focus = .name
  }

  private func createAccount(_ address: BotroomAddress, setupToken: String?) async {
    guard !busy, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, password.count >= 12 else { return }
    busy = true
    defer { busy = false }
    problem = nil
    show(await store.register(address, name: name, email: email, password: password, setupToken: setupToken))
  }

  private func signIn(_ address: BotroomAddress) async {
    guard !busy, !email.isEmpty, !password.isEmpty else { return }
    busy = true
    defer { busy = false }
    problem = nil
    show(await store.signIn(address, email: email, password: password))
  }

  private func passkey(_ address: BotroomAddress) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    problem = nil
    let handoff = PasskeyHandoff()
    switch await sheet.run(handoff, on: address) {
    case .cancelled: return
    case .refused(let message): problem = message
    case .signedIn(let code): show(await store.signIn(address, code: code, handoff: handoff))
    }
  }

  private func show(_ result: AuthClient.SignInResult) {
    switch result {
    case .signedIn:
      Haptics.play(.success)
      password = ""
    case .refused(let message): problem = message
    case .rateLimited: problem = Copy.rateLimited
    case .notBotroom: problem = Copy.notBotroom
    case .offline: problem = Copy.offline
    case .tlsFailure: problem = Copy.tlsFailure
    case .unreachable: problem = Copy.serverUnreachable
    }
  }
}
