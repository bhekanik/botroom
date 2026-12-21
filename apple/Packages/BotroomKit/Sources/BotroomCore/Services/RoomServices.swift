import Foundation
import Observation

@MainActor @Observable
public final class RoomServices {
  public let chatGPT: ChatGPTStore
  public let openRouter: OpenRouterStore
  public let customProviders: CustomProvidersStore
  public let webSearch: WebSearchStore
  public let homeAssistant: HomeAssistantStore
  public let appleHealth: AppleHealthStore
  public let whatsApp: WhatsAppStore
  public let jobSearch: JobSearchStore
  public let tools: ToolsStore
  public let builtInSkills: BuiltInSkillsStore
  public let mySkills: MySkillsStore
  public let apps: AppConnectionsStore
  public let outsideServices: ServicePage<OutsideServices>
  public let connection: ServicePage<ServerConnection>
  public let computers: ComputersStore
  public let doctor: DoctorStore
  public let tokens: AccessTokensStore
  public let signIns: SignedInDevicesStore
  public let activity: ServicePage<AdvancedSnapshot>
  public let approvalNumbers: ServicePage<ApprovalNumbers>
  public let household: HouseholdSharingStore
  public let dreams: DreamActions
  public let quietHours: QuietHoursStore
  private let account: ServiceAccount
  @ObservationIgnored private var botSkills: [String: BuiltInSkillsStore] = [:]
  private var active = true

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    let account = ServiceAccount(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.account = account
    chatGPT = ChatGPTStore(account)
    openRouter = OpenRouterStore(account)
    customProviders = CustomProvidersStore(account)
    webSearch = WebSearchStore(account)
    homeAssistant = HomeAssistantStore(account)
    appleHealth = AppleHealthStore(account)
    whatsApp = WhatsAppStore(account)
    jobSearch = JobSearchStore(account)
    tools = ToolsStore(account)
    builtInSkills = BuiltInSkillsStore(account)
    mySkills = MySkillsStore(account)
    apps = AppConnectionsStore(account)
    outsideServices = ServicePage(account: account, path: "/api/v1/outside-services", unreadable: "Couldn’t load this list.", decode: ServiceEnvelope<OutsideServices>.decode)
    connection = ServicePage(account: account, read: ServerConnection.read, decode: ServerConnection.decode)
    computers = ComputersStore(account)
    doctor = DoctorStore(account)
    tokens = AccessTokensStore(account)
    signIns = SignedInDevicesStore(account)
    activity = ServicePage(account: account, path: "/api/v1/workspace?transcript=none", unreadable: "Couldn’t load the activity.") { AdvancedSnapshot.decode($0) }
    approvalNumbers = ServicePage(account: account, path: "/api/v1/trust", unreadable: "Couldn’t load the approval numbers.", decode: ApprovalNumbers.decode)
    household = HouseholdSharingStore(account)
    dreams = DreamActions(account)
    quietHours = QuietHoursStore(account)
    let tools = tools
    apps.page.didChange = { Task { await tools.google.invalidate() } }
    computers.page.didChange = { Task { await tools.workspace.invalidate() } }
    builtInSkills.page.didChange = { [weak self] in
      for store in self?.botSkills.values.map({ $0 }) ?? [] { Task { await store.page.invalidate() } }
    }
  }

  public var workspace: ServicesWorkspace? { tools.workspace.value }

  public func skills(forBot botId: String, chatId: @escaping @MainActor () -> String?) -> BuiltInSkillsStore {
    if let held = botSkills[botId] { return held }
    let made = BuiltInSkillsStore(account, botId: botId, chatId: chatId)
    if !active { made.suspend() }
    botSkills[botId] = made
    return made
  }

  var didChangeModels: @MainActor () -> Void = {} {
    didSet {
      chatGPT.page.didChange = didChangeModels
      openRouter.page.didChange = didChangeModels
      customProviders.page.didChange = didChangeModels
    }
  }

  func suspend() {
    active = false
    for store in botSkills.values { store.suspend() }
    chatGPT.suspend()
    openRouter.suspend()
    customProviders.suspend()
    webSearch.page.suspend()
    homeAssistant.page.suspend()
    appleHealth.stopSync()
    appleHealth.page.suspend()
    whatsApp.page.suspend()
    jobSearch.page.suspend()
    tools.suspend()
    builtInSkills.suspend()
    mySkills.suspend()
    apps.suspend()
    outsideServices.suspend()
    connection.suspend()
    computers.suspend()
    doctor.suspend()
    tokens.suspend()
    signIns.suspend()
    activity.suspend()
    approvalNumbers.suspend()
    household.suspend()
    dreams.suspend()
    quietHours.page.suspend()
  }

  func activate() {
    active = true
    for store in botSkills.values { store.page.activate() }
    chatGPT.page.activate()
    openRouter.page.activate()
    customProviders.page.activate()
    webSearch.page.activate()
    homeAssistant.page.activate()
    appleHealth.page.activate()
    whatsApp.page.activate()
    jobSearch.page.activate()
    tools.workspace.activate()
    tools.google.activate()
    tools.pages.activate()
    builtInSkills.page.activate()
    mySkills.activate()
    apps.page.activate()
    outsideServices.activate()
    connection.activate()
    computers.page.activate()
    doctor.activate()
    tokens.page.activate()
    signIns.page.activate()
    activity.activate()
    approvalNumbers.activate()
    quietHours.page.activate()
  }

  func invalidate() {
    Task { await chatGPT.page.invalidate() }
    Task { await openRouter.page.invalidate() }
    Task { await customProviders.page.invalidate() }
    Task { await webSearch.page.invalidate() }
    Task { await homeAssistant.page.invalidate() }
    Task { await appleHealth.page.invalidate() }
    Task { await whatsApp.page.invalidate() }
    Task { await jobSearch.page.invalidate() }
    Task { await tools.workspace.invalidate() }
    Task { await tools.google.invalidate() }
    Task { await tools.pages.invalidate() }
    Task { await builtInSkills.page.invalidate() }
    for store in botSkills.values { Task { await store.page.invalidate() } }
    Task { await mySkills.invalidate() }
    Task { await apps.page.invalidate() }
    Task { await outsideServices.invalidate() }
    Task { await connection.invalidate() }
    Task { await computers.page.invalidate() }
    Task { await doctor.invalidate() }
    Task { await tokens.page.invalidate() }
    Task { await signIns.page.invalidate() }
    Task { await activity.invalidate() }
    Task { await approvalNumbers.invalidate() }
  }
}

extension RoomStore {
  public func skills(forBot botId: String) -> BuiltInSkillsStore {
    services.skills(forBot: botId) { [weak self] in self?.chatIds[botId] }
  }
}
