import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite struct VaultStoreTests {
  private typealias F = SafetyFixtures
  private let updatePath = "POST /api/v1/vault/secrets/github_token/update", replacePath = "POST /api/v1/vault/secrets/github_token/replace", deletePath = "POST /api/v1/vault/secrets/github_token/delete"

  private func opened(_ server: ScriptedServer, _ reads: ScriptedServer.Reply...) async -> VaultStore {
    for read in reads { server.on(F.vaultPath, read) }
    let store = F.vaultStore(server)
    await store.refresh()
    return store
  }

  private func draft(_ change: (inout SecretDraft) -> Void = { _ in }) -> SecretDraft {
    var draft = SecretDraft()
    draft.label = "Council tax key"
    draft.use = SecretUse(hosts: "Council.example.org, forms.example.org council.example.org", programs: "mxr, gh", botIds: ["pa"])
    change(&draft)
    return draft
  }

  private var added: [String: Any] { F.secret("council_tax_key", label: "Council tax key") }

  @Test func addingSendsTheValueInOneBodyAndNowhereElse() async throws {
    let server = ScriptedServer()
    server.on(F.addPath, F.reply(F.vault([F.secret(), added])))
    let store = await opened(server, F.reply(F.vault()))
    let form = draft()
    let values = F.values(form.fields)
    #expect(await store.add(form, values: values) == .done)
    let body = server.json(server.requests(F.addPath)[0])
    #expect(Set(body.keys) == ["name", "label", "purpose", "use", "botIds", "allBots", "values"])
    #expect(body["name"] as? String == "council_tax_key" && body["botIds"] as? [String] == ["pa"] && body["allBots"] as? Bool == false && body["values"] as? [String: String] == ["value": SecretFixtures.password])
    #expect(body["use"] as? [String: [String]] == ["hosts": ["council.example.org", "forms.example.org"], "commands": ["mxr", "gh"]])
    let carrying = server.sent.filter { String(decoding: $0.httpBody ?? Data(), as: UTF8.self).contains(SecretFixtures.password) }
    #expect(carrying.count == 1 && server.sent.allSatisfy { !($0.url?.absoluteString ?? "").contains(SecretFixtures.password) })
    #expect(!dumped(store).contains(SecretFixtures.password) && !dumped(form).contains(SecretFixtures.password) && !dumped(values).contains(SecretFixtures.password))
    #expect(store.value?.secret("council_tax_key") != nil && store.pending == nil)
  }

  @Test func aLoginSendsItsFieldsAndAnIncompleteFormSendsNothing() async throws {
    let server = ScriptedServer()
    server.on(F.addPath, F.reply(F.vault()))
    let store = await opened(server, F.reply(F.vault()))
    let login = draft { $0.kind = .login }
    #expect(await store.add(login, values: F.values(login.fields)) == .done)
    let body = server.json(server.requests(F.addPath)[0])
    #expect((body["fields"] as? [[String: Any]])?.compactMap { $0["secret"] as? Bool } == [false, true] && (body["values"] as? [String: String])?.keys.sorted() == ["password", "username"])
    #expect(await store.add(login, values: F.values([])) == .dropped)
    #expect(await store.add(draft { $0.typedName = "Bad name" }, values: F.values(draft().fields)) == .dropped)
    #expect(await store.add(draft { $0.use.hosts = "*.example.org" }, values: F.values(draft().fields)) == .dropped)
    #expect(server.requests(F.addPath).count == 1)
  }

  @Test func aLostAddIsReadBackAndNeverSentAgain() async throws {
    let server = ScriptedServer()
    server.on(F.addPath, F.lost)
    let store = await opened(server, F.reply(F.vault()), F.reply(F.vault([F.secret(), added])))
    #expect(await store.add(draft(), values: F.values(draft().fields)) == .done && server.requests(F.addPath).count == 1)
    let missed = ScriptedServer()
    missed.on(F.addPath, F.lost)
    let kept = await opened(missed, F.reply(F.vault()))
    #expect(await kept.add(draft(), values: F.values(draft().fields)) == .refused("\(PreferenceRequest.unreachable) \(VaultStore.typeAgain)"))
    let blind = ScriptedServer()
    blind.on(F.addPath, F.lost)
    let held = await opened(blind, F.reply(F.vault()), F.lost, F.reply(F.vault([F.secret(), added])))
    #expect(await held.add(draft(), values: F.values(draft().fields)) == .refused(VaultStore.unconfirmed) && !held.canChange)
    #expect(await held.add(draft(), values: F.values(draft().fields)) != .done, "A retyped value is never taken for an earlier one.")
    await held.refresh()
    #expect(held.settledLate == .add(name: "council_tax_key", label: "Council tax key") && blind.requests(F.addPath).count == 1)
  }

  @Test func aRefusedAddKeepsTheServersWordsAndAsksForTheValueAgain() async throws {
    let taken = "You already have a secret named council_tax_key."
    let server = ScriptedServer()
    server.on(F.addPath, F.refusal(taken))
    let store = await opened(server, F.reply(F.vault([F.secret(), added])))
    #expect(await store.add(draft(), values: F.values(draft().fields)) == .refused("\(taken) \(VaultStore.typeAgain)"))
    #expect(store.problem(for: .add) != nil && store.canChange)
  }

  @Test func aReplaceCountsOnlyWhenTheVaultRecordsANewOne() async throws {
    func outcome(_ after: Int) async -> ChangeOutcome {
      let server = ScriptedServer()
      server.on(replacePath, F.lost)
      let before = F.vault(audit: [F.replaced(4)])
      let store = await opened(server, F.reply(before), F.reply(before), F.reply(F.vault(audit: [F.replaced(after)])))
      let secret = store.value!.secrets[0]
      let outcome = await store.replace(secret, values: F.values(secret.fields))
      #expect(server.requests(replacePath).count == 1)
      return outcome
    }
    #expect(await outcome(5) == .done)
    #expect(await outcome(4) != .done)
  }

  @Test func anEditThatWouldUndoANewerChangeIsRefusedBeforeItIsSent() async throws {
    let server = ScriptedServer()
    let store = await opened(server, F.reply(F.vault()), F.reply(F.vault([F.secret(bots: [])])))
    let secret = try #require(store.value?.secrets.first)
    #expect(await store.set(SecretUse(secret), for: secret) == .refused(VaultStore.moved))
    #expect(await store.replace(secret, values: F.values(secret.fields)) == .refused(VaultStore.moved))
    #expect(server.requests(updatePath).isEmpty && server.requests(replacePath).isEmpty)
    let gone = ScriptedServer()
    let empty = await opened(gone, F.reply(F.vault()), F.reply(F.vault([])))
    let removed = try #require(empty.value?.secrets.first)
    #expect(await empty.set(SecretUse(removed), for: removed) == .refused(VaultStore.moved))
  }

  @Test func whichBotsUseASecretIsSentInFullAndReadBack() async throws {
    let server = ScriptedServer()
    server.on(updatePath, F.lost)
    let store = await opened(server, F.reply(F.vault()), F.reply(F.vault()), F.reply(F.vault([F.secret(bots: [], every: true, hosts: ["api.github.com", "b.example.com"])])))
    let secret = try #require(store.value?.secrets.first)
    var use = SecretUse(secret)
    use.botIds = []
    use.allBots = true
    use.hosts += ", B.example.com"
    #expect(await store.set(use, for: secret) == .done)
    let body = server.json(server.requests(updatePath)[0])
    #expect(body["botIds"] as? [String] == [] && body["allBots"] as? Bool == true && body["use"] as? [String: [String]] == ["hosts": ["api.github.com", "b.example.com"], "commands": []])
    use.hosts = "*"
    #expect(await store.set(use, for: secret) == .refused("Wildcards are not supported.") && server.requests(updatePath).count == 1)
  }

  @Test func aDeleteIsReadBackAndAPressAfterAFailedReadReadsFirst() async throws {
    let server = ScriptedServer()
    server.on(deletePath, F.lost)
    let store = await opened(server, F.reply(F.vault()), F.lost, F.reply(F.vault([])))
    let secret = try #require(store.value?.secrets.first)
    #expect(await store.delete(secret) == .refused(VaultStore.unconfirmed))
    #expect(await store.delete(secret) == .done && server.requests(deletePath).count == 1)
  }

  @Test func theListNeverShowsAValueAndLeavesOutTheJobSearchKey() throws {
    let snapshot = try #require(VaultSnapshot.decode(bytes(F.vault([F.secret(), F.secret("firecrawl_api_key"), ["name": "odd"], F.secret("gone", bots: ["old-bot"])]))))
    #expect(snapshot.shown.map(\.name) == ["github_token", "gone"] && snapshot.unreadable == 1)
    #expect(snapshot.shown[0].bots == "PA" && snapshot.shown[0].uses == "api.github.com")
    #expect(snapshot.choices(for: snapshot.shown[1]).map(\.id) == ["pa", "old-bot"], "A bot the account does not own can still be switched off.")
  }

  @Test(arguments: [("GitHub token", "github_token"), ("  Café key! ", "cafe_key"), ("2FA", "secret_2fa"), ("***", ""), ("Ünïque", "unique")])
  func aNameComesFromTheLabel(_ label: String, _ name: String) {
    #expect(SecretDraft.name(from: label) == name)
  }

  @Test func signOutSendsNothingMore() async throws {
    var current = true, ended = false
    let server = ScriptedServer()
    server.on(F.vaultPath, F.reply(F.vault()))
    server.on(F.addPath, F.signedOut)
    let store = F.vaultStore(server, current: { current }, signedOut: { ended = true })
    await store.refresh()
    #expect(await store.add(draft(), values: F.values(draft().fields)) == .dropped && ended)
    current = false
    #expect(await store.add(draft(), values: F.values(draft().fields)) != .done && server.requests(F.addPath).count == 1)
    store.suspend()
    #expect(!store.canChange)
  }

  private func dumped(_ value: Any) -> String {
    var text = ""
    dump(value, to: &text)
    return text + String(describing: value) + String(reflecting: value)
  }

  private func bytes(_ data: [String: Any]) -> Data {
    guard case .result(let result) = F.reply(data) else { return Data() }
    return result.body
  }
}
