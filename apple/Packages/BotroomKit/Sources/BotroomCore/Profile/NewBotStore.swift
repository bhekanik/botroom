import BotroomContract
import Foundation
import Observation

public struct NewBotSnapshot: Equatable, Sendable {
  struct Existing: Equatable, Sendable { let id: String; let name: String; let mine: Bool }
  public struct Model: Equatable, Sendable { public let ref: ModelRef; public let name: String }
  public struct Choice: Equatable, Sendable {
    public let model: Model?
    public let defaultGone: Bool
    public let ownModel: Bool
  }

  let bots: [Existing]
  public let workspaceOwner: Bool
  public let canFace: Bool
  public let choice: Choice
  public let starterBotSeeded: Bool?
  public var existingNames: [String] { bots.map(\.name) }

  static func decode(_ body: Data) -> NewBotSnapshot? {
    guard let data = try? JSONDecoder().decode(BotWorkspaceWire.self, from: body).data, let models = ModelsSnapshot.decode(body) else { return nil }
    let preferred = data.preferred.map { Model(ref: ModelRef(provider: $0.provider, model: $0.id), name: $0.name ?? $0.id) }
    return NewBotSnapshot(
      bots: data.bots.map { Existing(id: $0.id, name: $0.profile.name, mine: $0.profile.access?.mine ?? models.owner) },
      workspaceOwner: models.owner, canFace: data.bots.first?.profile.faceCustom != nil, choice: choose(models, preferred: preferred),
      starterBotSeeded: data.starterBotSeeded)
  }

  static func choose(_ models: ModelsSnapshot, preferred: Model?) -> Choice {
    if let preferred, models.newBot?.elsewhere == .route { return Choice(model: preferred, defaultGone: false, ownModel: true) }
    let gone = models.newBot?.unavailable ?? false
    let included = models.models.filter { !$0.payPerUse && !$0.custom && $0.ref.provider != "openrouter" && !$0.needsSignIn }
    let paid = models.models.filter { $0.payPerUse || $0.custom }
    let own = preferred.flatMap { preferred in included.first { $0.ref == preferred.ref } }
    let subscription = gone ? nil : own ?? included.first(where: \.visible) ?? included.first
    let paying = paid.first(where: \.visible) ?? paid.first
    return Choice(model: (subscription ?? paying).map { Model(ref: $0.ref, name: $0.name) }, defaultGone: gone, ownModel: subscription == nil && paying?.payPerUse == true)
  }

  func made(_ name: String, besides before: Set<String>) -> String? {
    bots.first { $0.mine && !before.contains($0.id) && $0.name == name }?.id
  }
}

public enum NewBotOutcome: Equatable, Sendable {
  case created(String), refused(String), unconfirmed, dropped
}

public struct BotSuggestionDraft: Equatable, Sendable {
  public let forName: String
  public let roleSummary: String
  public let tagline: String
  public let focusOptions: [String]
  public let defaultFocuses: [String]
  public let instructions: String
}

@MainActor @Observable
public final class NewBotStore {
  public private(set) var creating = false
  public private(set) var problem: String?
  public var value: NewBotSnapshot? { readback.value }
  public var busy: Bool { readback.busy }
  public var canCreate: Bool { readback.canChange && waiting == nil && value?.choice.model != nil }
  public var unconfirmed: Bool { waiting != nil }
  public var readError: String? { readback.error }

  private struct Waiting { let name: String; let before: Set<String> }
  private static let unreadable = "Could not read Botroom's response. Check again."
  private let readback: PreferenceReadback<NewBotSnapshot>
  private let address: BotroomAddress
  private let cookie: String
  private let http: any HTTPClient
  private var waiting: Waiting?

  init(address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    self.address = address; self.cookie = cookie; self.http = http
    readback = PreferenceReadback(unconfirmed: "Could not confirm the new bot. Check again before you create it.",
                                  isCurrent: isCurrent, onSignedOut: onSignedOut) {
      await PreferenceRequest(path: "/api/v1/workspace?transcript=none")
        .reply(http, address: address, cookie: cookie, unreadable: "Could not read your models. Check again.", decode: NewBotSnapshot.decode)
    }
  }

  func suspend() { readback.suspend(); creating = false; waiting = nil; problem = nil }
  func activate() { readback.activate() }
  public func clearProblem() { problem = nil }

  @discardableResult public func open() async -> String? {
    problem = nil
    await readback.refresh()
    guard let waiting, readback.fresh else { return nil }
    self.waiting = nil
    return value?.made(waiting.name, besides: waiting.before)
  }

  public func create(
    name: String, instructions: String, face: FaceRecord,
    templateId: String? = nil, focusOptions: [String]? = nil,
    greet: Bool = true, firstRun: Bool = false
  ) async -> NewBotOutcome {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !creating, canCreate, !name.isEmpty, let value, let model = value.choice.model else { return .dropped }
    guard let request = PreferenceRequest.json("/api/v1/bots", Components.Schemas.BotCreate(
      face: .init(body: face.body, color: face.color, eyeScale: face.eyeScale, eyes: face.eyes, v: Double(face.v)),
      firstRun: firstRun ? true : nil,
      focusOptions: focusOptions?.isEmpty == false ? focusOptions : nil,
      greet: greet,
      instructions: instructions, model: model.ref.model, name: name, provider: model.ref.provider,
      templateId: templateId)) else { return .dropped }
    creating = true; problem = nil
    defer { creating = false }
    let before = Set(value.bots.map(\.id))
    var refusal: String?
    let outcome = await readback.save {
      switch await request.serverReply(http, address: address, cookie: cookie) {
      case .ok(let body):
        return (try? JSONDecoder().decode(Components.Schemas.BotDetailEnvelope.self, from: body)).map { .value($0.data.id) } ?? .failed(Self.unreadable)
      case .botroomError(let status, let code, let message):
        if status == 401 || code == "auth_required" { return .signedOut }
        if (400..<500).contains(status) { refusal = message }
        return .failed(message)
      case .authError, .notBotroom: return .failed(Self.unreadable)
      case nil: return .failed(PreferenceRequest.unreachable)
      }
    } adopt: { _ in nil } landed: { $0.made(name, besides: before) != nil }
    switch outcome {
    case .saved(let id): return .created(id)
    case .readBack:
      if refusal == nil, let id = self.value?.made(name, besides: before) { return .created(id) }
      return refuse(refusal ?? Self.unreadable)
    case .refused(let message): return refuse(message)
    case .unconfirmed:
      if let refusal { return refuse(refusal) }
      waiting = Waiting(name: name, before: before)
      problem = readback.error
      return .unconfirmed
    case .dropped: return .dropped
    }
  }

  public func suggest(name: String) async -> BotSuggestionDraft? {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.count >= 3 else { return nil }
    guard let request = PreferenceRequest.json("/api/v1/bots/suggest", Components.Schemas.BotSuggest(name: trimmed)) else {
      return nil
    }
    guard case .ok(let body) = await request.serverReply(http, address: address, cookie: cookie),
          let envelope = try? JSONDecoder().decode(Components.Schemas.BotSuggestionEnvelope.self, from: body) else {
      return nil
    }
    let data = envelope.data
    guard data.kind == "domain", data.source == "model", !data.roleSummary.isEmpty else { return nil }
    return BotSuggestionDraft(
      forName: trimmed.lowercased(),
      roleSummary: data.roleSummary,
      tagline: data.tagline,
      focusOptions: data.focusOptions,
      defaultFocuses: data.defaultFocuses,
      instructions: data.instructions
    )
  }

  public func createDefaultPA() async -> NewBotOutcome {
    let pa = BotLibrary.defaultPA
    return await create(
      name: pa.name,
      instructions: pa.instructions,
      face: pa.face,
      templateId: pa.id,
      focusOptions: pa.defaultFocuses,
      greet: true,
      firstRun: true
    )
  }

  private func refuse(_ message: String) -> NewBotOutcome {
    problem = message
    return .refused(message)
  }
}
