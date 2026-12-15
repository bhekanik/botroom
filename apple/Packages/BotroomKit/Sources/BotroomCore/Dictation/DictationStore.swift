import Foundation
import Observation

@MainActor
public struct DictationDraft {
  public let botId: String
  public let chatId: @MainActor () -> String?
  public let context: @MainActor () -> String?
  public let insert: @MainActor (String) -> Void

  public init(botId: String, chatId: @escaping @MainActor () -> String?, context: @escaping @MainActor () -> String?,
              insert: @escaping @MainActor (String) -> Void) {
    self.botId = botId
    self.chatId = chatId
    self.context = context
    self.insert = insert
  }

  public nonisolated static func appended(_ words: String, to draft: String) -> String {
    draft.last.map { !$0.isWhitespace } == true ? "\(draft) \(words)" : draft + words
  }
}

public struct DictationNotice: Equatable, Sendable {
  public enum Action: Equatable, Sendable { case voiceSettings, usage, systemSettings }
  public let message: String
  public var action: Action? = nil
}

@MainActor @Observable
public final class DictationMeter {
  public internal(set) var level = 0.0
}

@MainActor @Observable
public final class DictationStore {
  public static let holdThreshold: Duration = .milliseconds(300)

  public let meter = DictationMeter()
  public private(set) var machine = DictationMachine()
  public private(set) var destination: String?
  public private(set) var maxSeconds = VoicePreferences.defaultMaxSeconds
  public private(set) var recordingSince: Date?
  public private(set) var insertions = 0
  private var notices: [String: DictationNotice] = [:]
  private var kept: [String: DictationClip] = [:]

  public var phase: DictationMachine.Phase { machine.phase }
  public var active: Bool { phase != .idle }

  private let address: BotroomAddress
  private let cookie: String
  private let client: VoiceClient
  private let isCurrent: @MainActor () -> Bool
  private let onSignedOut: @MainActor () -> Void
  @ObservationIgnored private let settings: @MainActor () async -> VoicePreferences?
  @ObservationIgnored private let makeRecorder: @MainActor () -> any DictationRecording
  @ObservationIgnored private var recorder: (any DictationRecording)?
  @ObservationIgnored private var draft: DictationDraft?
  @ObservationIgnored private var clip: DictationClip?
  @ObservationIgnored private var notice: DictationNotice?
  @ObservationIgnored private var words = ""
  @ObservationIgnored private var upload: Task<Void, Never>?
  @ObservationIgnored private var liveAt: ContinuousClock.Instant?
  @ObservationIgnored private var pressRun: Int?
  @ObservationIgnored private var visits: [UUID] = []
  @ObservationIgnored private var ended = false

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool,
       onSignedOut: @escaping @MainActor () -> Void, settings: @escaping @MainActor () async -> VoicePreferences?,
       makeRecorder: @escaping @MainActor () -> any DictationRecording = DictationStore.deviceRecorder) {
    self.address = address
    self.cookie = cookie
    self.client = VoiceClient(http: http)
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    self.settings = settings
    self.makeRecorder = makeRecorder
    DictationFolder.empty(DictationFolder.caches)
  }

  static func deviceRecorder() -> any DictationRecording {
    #if DEBUG
    if let fixture = FixtureInput.requested() { return DictationRecorder(input: fixture) }
    #endif
    return DictationRecorder(input: MicrophoneInput())
  }

  func useRecorder(_ recorder: any DictationRecording) { self.recorder = recorder }

  public func blocksSend(_ botId: String) -> Bool { active && machine.botId == botId }
  public func notice(for botId: String) -> DictationNotice? { active ? nil : notices[botId] }
  public func keepsRecording(for botId: String) -> Bool { kept[botId] != nil }
  public func canStart(_ botId: String) -> Bool { usable && kept[botId] == nil && phase == .idle }

  public func prepare() { Task { _ = await settings() } }

  public func toggle(_ draft: DictationDraft) {
    guard usable, phase == .recording || kept[draft.botId] == nil else { return }
    if phase == .idle { self.draft = draft }
    send(.tap(botId: draft.botId))
  }

  public func press(_ draft: DictationDraft) {
    let before = machine.run
    toggle(draft)
    pressRun = machine.run != before && phase == .starting ? machine.run : nil
  }

  public func release() {
    defer { pressRun = nil }
    guard let pressRun, pressRun == machine.run, phase == .recording, let liveAt,
          ContinuousClock.now - liveAt >= Self.holdThreshold, let draft else { return }
    toggle(draft)
  }

  public func proceed() { send(.continued) }

  public func cancel() {
    send(.cancel)
    if let botId = machine.botId { notices[botId] = kept[botId].map { _ in DictationNotice(message: DictationCopy.stillKept) } }
  }

  public func retry(_ draft: DictationDraft) {
    guard usable, phase == .idle, let clip = kept[draft.botId] else { return }
    self.draft = draft
    self.clip = clip
    send(.retry(botId: draft.botId))
  }

  public func dismiss(_ botId: String) {
    guard phase == .idle else { return }
    notices[botId] = nil
    kept[botId] = nil
  }

  public func enter(_ visit: UUID, interruptRecording: Bool = false) {
    guard visits.last != visit else { return }
    if interruptRecording, active, phase != .keeping { cancel() }
    visits.removeAll { $0 == visit }
    visits.append(visit)
  }

  public func leave(_ visit: UUID) {
    let wasCurrent = visits.last == visit
    visits.removeAll { $0 == visit }
    if wasCurrent, active, phase != .keeping { cancel() }
  }

  public func interrupt() { send(.interrupted) }

  func resume() { ended = false }

  func suspend() {
    if isCurrent() { interrupt() } else { end() }
  }

  func end() {
    send(.cancel)
    ended = true
    notices = [:]
    kept = [:]
    draft = nil
    clip = nil
    words = ""
    destination = nil
    recorder = nil
  }

  private var usable: Bool { !ended && isCurrent() }

  private func send(_ event: DictationMachine.Event) {
    guard !ended else { return }
    let outcome = machine.apply(event)
    if phase != .recording { recordingSince = nil; liveAt = nil; meter.level = 0 }
    guard case .applied(let effects) = outcome else { return }
    for effect in effects { perform(effect) }
    if phase == .idle { draft = nil; clip = nil; words = ""; notice = nil }
  }

  private func perform(_ effect: DictationMachine.Effect) {
    guard let botId = machine.botId else { return }
    let run = machine.run
    switch effect {
    case .begin: notices[botId] = nil
    case .loadSettings: Task { await loadSettings(run) }
    case .startRecorder: Task { await startRecorder(run) }
    case .stopRecorder: Task { await stopRecorder(run) }
    case .cancelRecorder: recorder?.cancel()
    case .problem, .showError: notices[botId] = notice
    case .tooShort: notices[botId] = DictationNotice(message: DictationCopy.tooShort)
    case .noSpeech:
      kept[botId] = nil
      notices[botId] = DictationNotice(message: DictationCopy.noSpeech)
    case .transcribe: upload = Task { await transcribe(run) }
    case .abortTranscription:
      upload?.cancel()
      upload = nil
    case .insert:
      kept[botId] = nil
      guard usable else { return }
      draft?.insert(words)
      insertions += 1
    case .keep: if let clip { kept[botId] = clip }
    case .keepUnsent:
      kept[botId] = clip
      notices[botId] = DictationNotice(message: DictationCopy.interrupted)
    }
  }

  private func loadSettings(_ run: Int) async {
    let value = await settings()
    guard usable, run == machine.run else { return }
    destination = value?.dictationDestination
    maxSeconds = value?.maxRecordingSeconds ?? VoicePreferences.defaultMaxSeconds
    if let problem = value?.dictationProblem {
      notice = DictationNotice(message: problem, action: .voiceSettings)
      return send(.blocked(run: run))
    }
    let recorder = self.recorder ?? makeRecorder()
    self.recorder = recorder
    send(recorder.permission == .undetermined ? .ask(run: run) : .ready(run: run))
  }

  private func startRecorder(_ run: Int) async {
    guard let recorder, run == machine.run else { return }
    do throws(DictationRecorderFailure) {
      try await recorder.start(maxSeconds: maxSeconds) { [weak self] level in
        guard let self, run == self.machine.run, self.phase == .recording else { return }
        self.meter.level = level
      } onEnd: { [weak self] end in
        self?.recorderEnded(end, run)
      }
      guard run == machine.run, phase == .starting else { return }
      recordingSince = .now
      liveAt = .now
      send(.started(run: run))
    } catch {
      guard run == machine.run else { return }
      notice = Self.notice(error)
      send(.startFailed(run: run))
    }
  }

  private func recorderEnded(_ end: DictationRecorderEnd, _ run: Int) {
    guard run == machine.run else { return }
    switch end {
    case .limit: send(.limit(run: run))
    case .interrupted: send(.interrupted)
    case .failed:
      notice = Self.notice(.failed)
      send(.broken(run: run))
    }
  }

  private func stopRecorder(_ run: Int) async {
    guard let recorder else { return }
    do throws(DictationRecorderFailure) {
      let clip = try await recorder.stop()
      guard run == machine.run else { return }
      self.clip = clip
      send(.clip(run: run, milliseconds: clip.milliseconds))
    } catch {
      guard run == machine.run else { return }
      notice = Self.notice(error)
      send(.clipFailed(run: run))
    }
  }

  private func transcribe(_ run: Int) async {
    guard run == machine.run, let clip, let draft else { return }
    guard let context = draft.context() else {
      notice = DictationNotice(message: DictationCopy.kept(DictationCopy.notReady))
      return send(.transcriptionFailed(run: run, keep: true))
    }
    let result = await client.transcribe(clip, address: address, cookie: cookie, context: context, chatId: draft.chatId())
    guard usable, run == machine.run else { return }
    switch result {
    case .words(let text):
      words = text.trimmingCharacters(in: .whitespacesAndNewlines)
      send(.transcribed(run: run, empty: words.isEmpty))
    case .signedOut:
      send(.cancel)
      onSignedOut()
    case .failed(let failure):
      if !failure.keep { kept[draft.botId] = nil }
      notice = DictationNotice(message: failure.keep ? DictationCopy.kept(failure.message) : failure.message, action: failure.action)
      send(.transcriptionFailed(run: run, keep: failure.keep))
    }
  }

  private static func notice(_ failure: DictationRecorderFailure) -> DictationNotice? {
    switch failure {
    case .denied: DictationNotice(message: DictationCopy.denied, action: .systemSettings)
    case .noMicrophone: DictationNotice(message: DictationCopy.noMicrophone)
    case .failed: DictationNotice(message: DictationCopy.microphoneFailed)
    case .cancelled: nil
    }
  }
}

enum DictationCopy {
  static let tooShort = String(localized: "That was too short to hear. Tap the mic, speak, then tap again.")
  static let noSpeech = String(localized: "Didn’t catch anything. Try again closer to the microphone.")
  static let notReady = String(localized: "Not ready yet. Try again in a moment.")
  static let denied = String(localized: "The microphone is off for Botroom.")
  static let noMicrophone = String(localized: "No microphone found. Connect one and try again.")
  static let microphoneFailed = String(localized: "The microphone stopped working. Try again.")
  static let interrupted = String(localized: "Recording stopped. Your recording is kept.")
  static let stillKept = String(localized: "Your recording is kept.")
  static func kept(_ reason: String) -> String { String(localized: "\(reason) Your recording is kept.") }
}
