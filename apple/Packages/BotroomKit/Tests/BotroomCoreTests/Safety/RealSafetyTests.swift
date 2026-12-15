import Foundation
import Testing
@testable import BotroomCore

@MainActor @Suite(.enabled(if: ProcessInfo.processInfo.environment["BOTROOM_REAL_ORIGIN"] != nil))
struct RealSafetyTests {
  @Test func everyChangeLandsOnTheServersOwnCode() async throws {
    let address = try BotroomAddress.parse(try #require(ProcessInfo.processInfo.environment["BOTROOM_REAL_ORIGIN"]), allowLoopbackHTTP: true)
    let http = URLSessionHTTPClient()
    let center = SafetyCenter(address: address, cookie: "fixture", http: http, chatId: { _ in nil }, isCurrent: { true }, onSignedOut: {})
    await center.policy.refresh()
    await center.trust.refresh()
    await center.vault.refresh()
    let names = try #require(center.policy.value), bot = try #require(names.grantable.first)

    for (destination, crossing) in [("council.example.org", CapabilityDraft.Crossing.read), ("sam@example.com", .send), ("forms.example.org", .send)] {
      var draft = CapabilityDraft(botId: bot.id)
      draft.destination = destination
      draft.crossing = crossing
      draft.picked = .days30
      #expect(await center.trust.grant(draft, names: names) == .done)
      let made = try #require(center.trust.value?.capabilities.first { $0.to == destination })
      #expect(made.isDescribed && made.botId == bot.id)
      #expect(await center.trust.grant(draft, names: names) != .done, "The server keeps one grant for one crossing.")
      #expect(await center.trust.revoke(made) == .done && center.trust.value?.capabilities.contains(made) == false)
    }

    var rule = RuleDraft(botId: bot.id)
    rule.workspaceId = "household"
    rule.path = "./docs/tax/"
    rule.pathMatch = .pathPrefix
    let fields = try #require(names.policy?.action("file_write")?.fields), revision = try #require(names.policy?.revision)
    #expect(await center.policy.set(.save(rule, id: nil, fields: fields), revision: revision) == .done)
    let saved = try #require(center.policy.value?.policy?.rules.first { $0.workspaceId == "household" && $0.botId == bot.id })
    #expect(rule.wire(fields).saved(saved) && center.policy.value?.canEdit(saved) == true)
    #expect(await center.policy.set(.remove(saved), revision: revision) == .refused("Policy revision changed. Refresh before editing."))
    #expect(await center.policy.set(.remove(saved), revision: try #require(center.policy.value?.policy?.revision)) == .done)
    _ = try await center.policy.test(rule, fields: fields).get()
    for on in [false, true] { #expect(await center.policy.set(.review(on), revision: try #require(center.policy.value?.policy?.revision)) == .done && center.policy.reviewOn == on) }

    guard center.vault.value?.available == true else { return }
    for kind in SecretDraft.Kind.allCases {
      var draft = SecretDraft()
      draft.label = "Fixture \(kind.rawValue)"
      draft.kind = kind
      draft.use = SecretUse(hosts: "Council.example.org", programs: "gh", botIds: [bot.id])
      #expect(await center.vault.add(draft, values: SafetyFixtures.values(draft.fields)) == .done)
      let secret = try #require(center.vault.value?.secret(draft.name))
      #expect(secret.hosts == ["council.example.org"] && secret.programs == ["gh"] && secret.fields.map(\.secret) == draft.fields.map(\.secret))
      let before = center.vault.value?.lastReplaced(secret.name) ?? 0
      #expect(await center.vault.replace(secret, values: SafetyFixtures.values(secret.fields)) == .done)
      #expect((center.vault.value?.lastReplaced(secret.name) ?? 0) > before)
      let held = try #require(center.vault.value?.secret(draft.name))
      #expect(await center.vault.set(SecretUse(allBots: true), for: held) == .done && center.vault.value?.secret(draft.name)?.allBots == true)
      #expect(await center.vault.delete(held) == .done && center.vault.value?.secret(draft.name) == nil)
    }
  }
}
