import BotroomContract
import Foundation

public struct DictationPreferences: Equatable, Sendable {
  public struct Language: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
  }

  public let provider: String
  public let fallback: String?
  public let language: String
  public let languages: [Language]
  public let providers: [VoiceProvider]
  public let maxSeconds: Double
  public let problem: String?
  let voiceModeProblem: String?

  init(_ value: Components.Schemas.Voice, providers listed: [VoiceProvider]) {
    provider = value.sttProvider
    fallback = value.sttFallback
    language = value.language
    var seen: Set<String> = []
    languages = value.languages.map { Language(id: $0.value, name: $0.label) }.filter { seen.insert($0.id).inserted }
    providers = listed
    let seconds = value.limits.maxRecordingSeconds
    maxSeconds = seconds.isFinite && (1...3600).contains(seconds) ? seconds : VoicePreferences.defaultMaxSeconds
    let ready = value.ready.stt
    if ready.ok { problem = nil; voiceModeProblem = nil } else {
      let label = listed.first { $0.id == ready.provider }?.name ?? "Your speech-to-text provider"
      func sentence(_ what: String) -> String {
        ["\(what) needs \(label) set up.", ready.reason, "Open Settings → Tools → Voice."].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
      }
      problem = sentence("Dictation")
      voiceModeProblem = sentence("Voice mode")
    }
  }

  public var chosen: VoiceProvider? { providers.first { $0.id == provider } }

  var destination: String? { chosen?.shortName }
}

public enum DictationChange: Equatable, Sendable {
  case provider(String), fallback(String?), language(String)

  func matches(_ value: DictationPreferences) -> Bool {
    switch self {
    case .provider(let id): value.provider == id
    case .fallback(let id): value.fallback == id
    case .language(let id): value.language == id
    }
  }

  func allowed(in value: DictationPreferences) -> Bool {
    switch self {
    case .provider(let id): value.providers.contains { $0.id == id && $0.canChoose }
    case .fallback(nil): true
    case .fallback(let id?): id != value.provider && value.providers.contains { $0.id == id && $0.canChoose }
    case .language(let id): value.languages.contains { $0.id == id }
    }
  }

  var body: Data? {
    switch self {
    case .provider(let id): try? JSONEncoder().encode(Components.Schemas.VoiceSettings(sttProvider: id))
    case .fallback(nil): Data(#"{"sttFallback":null}"#.utf8)
    case .fallback(let id?): try? JSONEncoder().encode(Components.Schemas.VoiceSettings(sttFallback: id))
    case .language(let id): try? JSONEncoder().encode(Components.Schemas.VoiceSettings(language: id))
    }
  }
}

extension VoicePreferences {
  public static let defaultMaxSeconds = 120.0
  public var maxRecordingSeconds: Double { dictation.maxSeconds }
  var dictationProblem: String? { dictation.problem }
  var dictationDestination: String? { dictation.destination }
}

extension PreferenceReadback<VoicePreferences> {
  func dictationSettings() async -> VoicePreferences? {
    if fresh, let value { return value }
    if let value, value.dictationProblem == nil {
      Task { await refresh() }
      return value
    }
    await refresh()
    while busy {
      do { try await Task.sleep(for: .milliseconds(50)) } catch { break }
    }
    return value
  }
}
