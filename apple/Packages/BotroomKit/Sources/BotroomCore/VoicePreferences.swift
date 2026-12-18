import BotroomContract
import Foundation
import Observation

public struct VoicePreferences: Equatable, Sendable {
  public let engine: String
  public let fallback: String?
  public let callEngine: String
  public let callFallback: String?
  public let speed: Double
  public let autoRead: Bool
  public let storage: Bool
  public let providers: [VoiceProvider]
  let keys: [String: Key]
  let cap: Cap
  public let dictation: DictationPreferences
  public var speechCapState: String { cap.state }

  init?(_ value: Components.Schemas.Voice) {
    guard value.speed.isFinite, (0.5...2).contains(value.speed) else { return nil }
    engine = value.ttsEngine; fallback = value.ttsFallback
    callEngine = value.callEngine; callFallback = value.callFallback
    speed = value.speed; autoRead = value.autoRead; storage = value.storage
    var seen: Set<String> = []
    providers = value.providers.compactMap(VoiceProvider.init).filter { seen.insert($0.id).inserted }
    keys = value.keys.additionalProperties.mapValues { Key(connected: $0.connected, readable: $0.readable, usingHouseholdKey: $0.usingHouseholdKey ?? false, last4: $0.last4,
                                                         householdCanUse: $0.householdCanUse) }
    cap = Cap(capMicros: value.cap.capMicros, spentMicros: value.cap.spentMicros, state: value.cap.state)
    dictation = DictationPreferences(value, providers: providers.filter { $0.kind == .stt })
    guard providers.contains(where: { $0.id == engine && $0.kind == .tts }) else { return nil }
  }
}

public enum VoicePreferenceChange: Equatable, Sendable {
  case engine(String), fallback(String?), callEngine(String), callFallback(String?), speed(Double), autoRead(Bool), dictation(DictationChange)

  func matches(_ value: VoicePreferences) -> Bool {
    switch self {
    case .engine(let id): value.engine == id
    case .fallback(let id): value.fallback == id
    case .callEngine(let id): value.callEngine == id
    case .callFallback(let id): value.callFallback == id
    case .speed(let speed): abs(value.speed - speed) < 0.001
    case .autoRead(let on): value.autoRead == on
    case .dictation(let change): change.matches(value.dictation)
    }
  }

  func allowed(in value: VoicePreferences) -> Bool {
    switch self {
    case .engine(let id): value.providers(.tts).contains { $0.id == id && $0.canChoose }
    case .fallback(nil): true
    case .fallback(let id?): id != value.engine && value.providers(.tts).contains { $0.id == id && $0.canChoose }
    case .callEngine(let id): value.providers(.call).contains { $0.id == id && $0.canChoose }
    case .callFallback(nil): true
    case .callFallback(let id?): id != value.callEngine && value.providers(.call).contains { $0.id == id && $0.canChoose }
    case .speed(let speed): speed.isFinite && (0.5...2).contains(speed)
    case .autoRead: true
    case .dictation(let change): change.allowed(in: value.dictation)
    }
  }

  var body: Data? {
    let encoder = JSONEncoder()
    return switch self {
    case .engine(let id): try? encoder.encode(Components.Schemas.VoiceSettings(ttsEngine: id))
    case .fallback(nil): Data(#"{"ttsFallback":null}"#.utf8)
    case .fallback(let id?): try? encoder.encode(Components.Schemas.VoiceSettings(ttsFallback: id))
    case .callEngine(let id): try? encoder.encode(Components.Schemas.VoiceSettings(callEngine: id))
    case .callFallback(nil): Data(#"{"callFallback":null}"#.utf8)
    case .callFallback(let id?): try? encoder.encode(Components.Schemas.VoiceSettings(callFallback: id))
    case .speed(let speed): try? encoder.encode(Components.Schemas.VoiceSettings(speed: speed))
    case .autoRead(let on): try? encoder.encode(Components.Schemas.VoiceSettings(autoRead: on))
    case .dictation(let change): change.body
    }
  }
}

@MainActor @Observable
public final class VoicePreferencesStore {
  public var value: VoicePreferences? { page.value }
  public var busy: Bool { page.busy }
  public var saving: Bool { page.readback.saving }
  public var fresh: Bool { page.fresh }
  public var error: String? { page.problem?.message }
  public var canChange: Bool { page.canChange }

  public let dictation: DictationStore
  public let voiceMode: VoiceModeStore
  public let page: ServicePage<VoicePreferences>
  var context: @MainActor () -> String? = { nil } {
    didSet { voiceMode.context = context }
  }

  private static let unreadable = "Could not read your voice settings. Check again."
  private let account: ServiceAccount

  init(address: BotroomAddress, cookie: String, http: any HTTPClient,
       isCurrent: @escaping @MainActor () -> Bool, onSignedOut: @escaping @MainActor () -> Void) {
    let account = ServiceAccount(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut)
    self.account = account
    let page = ServicePage<VoicePreferences>(account: account, path: "/api/v1/voice", unreadable: Self.unreadable, decode: Self.decode)
    self.page = page
    dictation = DictationStore(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut,
                               settings: { await page.readback.dictationSettings() })
    voiceMode = VoiceModeStore(address: address, cookie: cookie, http: http, isCurrent: isCurrent, onSignedOut: onSignedOut,
                               settings: { await page.readback.dictationSettings() }, refreshSettings: { Task { await page.refresh() } })
  }

  func suspend() { page.suspend(); dictation.suspend(); voiceMode.end() }

  func activate() { page.activate(); dictation.resume(); voiceMode.resume() }

  public func activateForCall() { activate() }

  func invalidate() async { await page.invalidate(unwatched: true) }

  public func refresh() async { await page.refresh() }

  public func set(_ change: VoicePreferenceChange) async {
    guard canChange, let value, change.allowed(in: value), !change.matches(value), let body = change.body else { return }
    await page.change(Key.settings, PreferenceRequest(path: "/api/v1/voice/settings", body: body)) { change.matches($1) }
  }

  public func makeTest(sample: any VoiceSampling) -> VoiceProviderTest {
    let voiceMode = voiceMode
    let test = VoiceProviderTest(account: account, context: { [weak self] in self?.context() }, sample: sample, busy: { voiceMode.active })
    voiceMode.onStart(test) { [weak test] in test?.cancel() }
    return test
  }

  private nonisolated static func decode(_ body: Data) -> VoicePreferences? {
    (try? JSONDecoder().decode(Components.Schemas.VoiceEnvelope.self, from: body)).flatMap { VoicePreferences($0.data) }
  }
}
