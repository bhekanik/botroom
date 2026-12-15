import Foundation
import Observation

public struct HouseholdKey: Equatable, Identifiable, Sendable {
  public let id: String
  public let label: String
  let purpose: String
  public let shared: Bool

  public var help: String { "\(purpose) Switch it off and your household is asked to set up their own." }

  public static let title = "Shared with your household"
  public static let emptyLabel = "Nothing to share yet"
  public static let emptyHelp = "A key you add for models, web search, voice or job search shows up here. Your household uses it until they add their own."
}

@MainActor @Observable
public final class HouseholdSharingStore {
  public private(set) var pending: Set<String> = []
  public private(set) var problems: [String: String] = [:]
  private let account: ServiceAccount
  @ObservationIgnored private var generation = 0
  static let unconfirmed = "Couldn’t confirm household sharing."

  init(_ account: ServiceAccount) { self.account = account }

  func suspend() {
    generation &+= 1
    for service in pending { problems[service] = Self.unconfirmed }
    pending = []
  }

  func send(service: String, enabled: Bool, readBack: @MainActor () async -> Bool?) async {
    struct Body: Encodable { let service: String; let enabled: Bool }
    guard !pending.contains(service), account.isCurrent(),
          let request = PreferenceRequest.service("/api/v1/household/sharing", Body(service: service, enabled: enabled)) else { return }
    let started = generation
    pending.insert(service)
    problems[service] = nil
    let reply: ChangeReply<Shared> = await request.changeReply(account.http, address: account.address, cookie: account.cookie,
                                                               unreadable: Self.unconfirmed, decode: Shared.decode)
    guard generation == started, account.isCurrent() else { return }
    if case .signedOut = reply { pending.remove(service); account.onSignedOut(); return }
    let landed = await readBack()
    guard generation == started, account.isCurrent() else { return }
    pending.remove(service)
    switch reply {
    case .value(let shared): problems[service] = shared.service == service && shared.enabled == enabled ? nil : Self.unconfirmed
    case .refused(let message): problems[service] = message
    case .lost(let message): problems[service] = landed == true ? nil : message
    case .signedOut: break
    }
  }

  struct Shared: Decodable, Sendable {
    let service: String
    let enabled: Bool
    static func decode(_ body: Data) -> Shared? { ServiceEnvelope<Shared>.decode(body) }
  }
}

extension HouseholdKey {
  static func rows(chatGPT: ChatGPTSignIn?, openRouter: OpenRouterSettings?, custom: [CustomProvider], search: WebSearchSettings?,
                   voice: VoicePreferences?, jobSearch: Bool?) -> [HouseholdKey] {
    var rows: [HouseholdKey] = []
    if let chatGPT, chatGPT.connected, let shared = chatGPT.householdCanUse {
      rows.append(HouseholdKey(id: "chatgpt", label: "ChatGPT sign-in", purpose: "Models on your ChatGPT plan.", shared: shared))
    }
    if let openRouter, openRouter.connected, let shared = openRouter.householdCanUse {
      rows.append(HouseholdKey(id: "openrouter", label: "OpenRouter key", purpose: "Pay-per-use models. Their use counts against your OpenRouter limit.", shared: shared))
    }
    for provider in custom where provider.mine {
      guard let shared = provider.householdCanUse else { continue }
      rows.append(HouseholdKey(id: provider.id, label: provider.name, purpose: "Your OpenAI-compatible provider.", shared: shared))
    }
    if let search, search.connected, let shared = search.householdCanUse {
      rows.append(HouseholdKey(id: search.provider, label: "\(search.label) key", purpose: "Web search for bots.", shared: shared))
    }
    if let voice {
      let order = voice.providers.compactMap(\.credential)
      let credentials = voice.keys.keys.sorted { (order.firstIndex(of: $0) ?? .max, $0) < (order.firstIndex(of: $1) ?? .max, $1) }
      for credential in credentials {
        guard let key = voice.keys[credential], key.connected, let shared = key.householdCanUse else { continue }
        let label = voice.providers.first { $0.credential == credential }?.credentialLabel ?? credential
        rows.append(HouseholdKey(id: credential, label: label, purpose: "Read aloud and dictation.", shared: shared))
      }
    }
    if let jobSearch {
      rows.append(HouseholdKey(id: "firecrawl", label: "Firecrawl key", purpose: "Job search.", shared: jobSearch))
    }
    return rows
  }
}

extension RoomStore {
  public var householdKeys: [HouseholdKey] {
    HouseholdKey.rows(chatGPT: services.chatGPT.page.value, openRouter: services.openRouter.page.value, custom: services.customProviders.page.value?.providers ?? [],
                      search: services.webSearch.page.value, voice: voicePreferences.value, jobSearch: services.workspace?.jobSearchHouseholdCanUse)
  }

  public func refreshHouseholdKeys() async {
    async let chatGPT: Void = services.chatGPT.page.refresh()
    async let openRouter: Void = services.openRouter.page.refresh()
    async let custom: Void = services.customProviders.page.refresh()
    async let search: Void = services.webSearch.page.refresh()
    async let voice: Void = voicePreferences.page.refresh()
    async let tools: Void = services.tools.workspace.refresh()
    _ = await (chatGPT, openRouter, custom, search, voice, tools)
  }

  public func shareWithHousehold(_ key: HouseholdKey, enabled: Bool) async {
    await services.household.send(service: key.id, enabled: enabled) { [weak self] in
      guard let self else { return nil }
      await self.refreshHouseholdKeys()
      return self.householdKeys.first { $0.id == key.id }.map { $0.shared == enabled }
    }
  }
}
