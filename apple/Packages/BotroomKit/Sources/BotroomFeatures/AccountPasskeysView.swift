import BotroomCore
import BotroomDesign
import SwiftUI

struct AccountPasskeysView: View {
  let account: AccountStore
  let profile: ConnectionProfile
  @State private var sheet = PasskeySheet()
  @State private var keys: [AccountPasskey]?
  @State private var removing: AccountPasskey?
  @State private var problem: String?
  @State private var message: String?
  @State private var busy = false
  @State private var adding = false
  @State private var removingId: String?

  private let auth = AuthClient()

  var body: some View {
    Form {
      Section {
        if let keys {
          if keys.isEmpty { Text("No passkey yet") }
          ForEach(keys) { key in
            HStack {
              VStack(alignment: .leading) {
                Text(key.label)
                if let host = key.host { Text(host).font(.footnote).foregroundStyle(.secondary) }
              }
              Spacer()
              Button(removingId == key.id ? "Removing…" : "Remove", role: .destructive) { removing = key }
                .buttonStyle(.borderless)
                .disabled(busy)
            }
          }
        } else if problem == nil {
          Text("Loading passkeys…").font(.footnote).foregroundStyle(Palette.muted).accessibilityLabel("Loading passkeys")
        }
        if let problem {
          Text(problem).foregroundStyle(Palette.destructive)
          Button(Copy.tryAgain) { Task { await load() } }.disabled(busy)
        }
      }
      Section {
        Button(adding ? "Adding passkey…" : "Add passkey") { Task { await add() } }
          .accessibilityIdentifier("passkeys.add")
          .disabled(busy)
        if let message { Text(message).foregroundStyle(.secondary) }
      } footer: {
        Text("A passkey works on the address where you add it. You will sign in to \(profile.address.host) to add one.")
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Passkeys")
    .task { await load() }
    .onDisappear { sheet.close() }
    .sheet(item: $removing) { key in
      ConfirmSheet(title: "Remove \(key.label)?", message: "Your password and other passkeys still work.", confirm: "Remove passkey", cancel: "Keep passkey") {
        await remove(key)
      }
    }
  }

  private var cookie: String? {
    account.currentProfile == profile ? account.sessionCookie() : nil
  }

  private func load() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    await read()
  }

  private func read() async {
    problem = nil
    guard let cookie else { return }
    do throws(AccountPasskeyError) {
      let result = try await auth.passkeys(profile.address, cookie: cookie)
      guard self.cookie == cookie, !Task.isCancelled else { return }
      keys = result
    } catch { report(error, cookie: cookie) }
  }

  private func add() async {
    guard !busy, let cookie else { return }
    busy = true
    adding = true
    defer { busy = false; adding = false }
    problem = nil
    message = nil
    let handoff = PasskeyHandoff()
    let answer = await sheet.open(handoff.link(profile.address, addPasskeyFor: profile.account.id))
    guard self.cookie == cookie else { return }
    await read()
    if let answer, handoff.registrationAdded(answer), problem == nil, self.cookie == cookie {
      message = "Passkey added. Next time, choose “Sign in with a passkey”."
    }
  }

  private func remove(_ key: AccountPasskey) async -> ChangeOutcome {
    guard !busy, let cookie else { return .dropped }
    busy = true
    removingId = key.id
    defer { busy = false; removingId = nil }
    problem = nil
    message = nil
    do throws(AccountPasskeyError) {
      try await auth.removePasskey(key.id, address: profile.address, cookie: cookie)
      guard self.cookie == cookie else { return .dropped }
      keys?.removeAll { $0.id == key.id }
      await read()
      return .done
    } catch {
      guard self.cookie == cookie, !Task.isCancelled else { return .dropped }
      if error == .signedOut {
        account.sessionEnded(for: profile)
        return .dropped
      }
      return .refused(error.localizedDescription)
    }
  }

  private func report(_ error: AccountPasskeyError, cookie: String) {
    guard self.cookie == cookie, !Task.isCancelled else { return }
    if error == .signedOut { account.sessionEnded(for: profile) }
    else { problem = error.localizedDescription }
  }
}
