import Foundation
import Observation

public struct ChatGPTSignIn: Equatable, Sendable, Decodable {
  public struct Prompt: Equatable, Sendable, Decodable {
    public let id: String
    public let placeholder: String
  }
  public struct Flow: Equatable, Sendable, Decodable {
    public let id: String
    public let status: String
    public let error: String?
    public let prompt: Prompt?
    let url: String?

    public var pending: Bool { status == "pending" }
    public var finishing: Bool { status == "finishing" }

    public var link: URL? {
      guard pending, let url, let parts = URLComponents(string: url), ["https", "http"].contains(parts.scheme), parts.host?.isEmpty == false else { return nil }
      return parts.url
    }
  }

  public let connected: Bool
  public let expired: Bool
  public let usingHouseholdSignIn: Bool
  public let flow: Flow?
  var householdCanUse: Bool? = nil

  public static let signOutEffect = "Your bots stop using your ChatGPT subscription; same-model routes and your fallback list take over."

  public var tone: ServiceTone { connected || usingHouseholdSignIn ? .online : .off }

  public var status: String {
    if flow?.pending == true { return "Waiting for you to finish signing in on OpenAI." }
    if flow?.finishing == true { return "Signed in. Loading your models…" }
    if expired { return "Your ChatGPT sign-in expired. Sign in again to use your subscription." }
    if flow?.status == "cancelled" { return "Sign-in cancelled. Your existing connection wasn’t removed." }
    if flow?.status == "expired" { return "Sign-in expired. Start again when you’re ready." }
    if usingHouseholdSignIn { return "Not signed in yourself. Your bots use the household’s shared ChatGPT sign-in until you sign in." }
    return connected ? "Connected. Your bots use your own ChatGPT subscription." : "Not connected. Sign in to your own ChatGPT to use models included in your plan."
  }
}

@MainActor @Observable
public final class ChatGPTStore {
  public enum Key {
    public static let start = "start"
    public static let cancel = "cancel"
    public static let signOut = "sign-out"
    public static let refresh = "refresh"
    public static let respond = "respond"
  }

  public let page: ServicePage<ChatGPTSignIn>
  public var value: ChatGPTSignIn? { page.value }
  private static let root = "/api/v1/providers/subscription"

  init(_ account: ServiceAccount) {
    page = ServicePage(account: account, path: Self.root, unreadable: "Couldn’t check your connection.", decode: ServiceEnvelope<ChatGPTSignIn>.decode)
  }

  func suspend() { page.suspend() }

  public func poll() async { await page.invalidate() }

  @discardableResult public func start() async -> Bool {
    await change(Key.start, .service("\(Self.root)/flows")) { before, now in
      now.flow != nil && now.flow?.id != before.flow?.id
    }
  }

  @discardableResult public func cancel(_ flow: ChatGPTSignIn.Flow) async -> Bool {
    await change(Key.cancel, .service(path(flow, "cancel"))) { _, now in now.flow?.id != flow.id || now.flow?.pending != true }
  }

  @discardableResult public func signOut() async -> Bool {
    await change(Key.signOut, .service("\(Self.root)/sign-out")) { _, now in !now.connected && !now.expired }
  }

  @discardableResult public func refreshModels() async -> Bool {
    await change(Key.refresh, .service("\(Self.root)/refresh")) { _, _ in false }
  }

  @discardableResult public func respond(_ callback: SecretText, flow: ChatGPTSignIn.Flow) async -> Bool {
    struct Body: Encodable { let promptId: String; let value: String }
    guard let prompt = flow.prompt else { return false }
    return await change(Key.respond, .service(path(flow, "respond"), Body(promptId: prompt.id, value: callback.value))) { _, now in
      now.flow?.id == flow.id && (now.flow?.pending != true || now.flow?.prompt?.id != prompt.id) && now.flow?.status != "cancelled"
    }
  }

  public func finish(_ callback: SecretText, flowId: String) async {
    for _ in 0..<20 where value?.flow?.prompt == nil || !page.canChange {
      guard value?.flow?.id == flowId, value?.flow?.pending == true else { return }
      await page.invalidate()
      if value?.flow?.prompt == nil || !page.canChange { try? await Task.sleep(for: .milliseconds(250)) }
    }
    guard let flow = value?.flow, flow.id == flowId, flow.pending else { return }
    await respond(callback, flow: flow)
  }

  private func path(_ flow: ChatGPTSignIn.Flow, _ action: String) -> String { "\(Self.root)/flows/\(PreferenceRequest.part(flow.id))/\(action)" }

  private func change(_ key: String, _ request: PreferenceRequest?, landed: @escaping (ChatGPTSignIn, ChatGPTSignIn) -> Bool) async -> Bool {
    await page.change(key, request, decode: { _ in true }, adopt: { _ in nil }, landed: landed) != nil
  }
}
