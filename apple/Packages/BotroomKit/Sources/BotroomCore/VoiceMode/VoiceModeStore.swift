import AVFoundation
import Foundation
import Observation

@MainActor
public protocol VoiceModeSpeech: AnyObject {
  func read(id: String, title: String, text: String, chatId: String?, route: any ReadAloudRoute)
  func pause()
  func resume()
  func rewind()
  func stop()
  var reading: Bool { get }
  var problem: String? { get }
}

public extension VoiceModeSpeech {
  func rewind() {}
}

@MainActor
public struct VoiceModeTarget {
  public let key: String
  public let title: String
  public let chatId: @MainActor () -> String?
  public let replies: @MainActor () -> [VoiceReply]
  public let live: @MainActor () -> String?
  public let busy: @MainActor () -> Bool
  public let typing: @MainActor () -> Bool
  public let send: @MainActor (String) async -> Bool
  public let speech: any VoiceModeSpeech

  public init(key: String, title: String, chatId: @escaping @MainActor () -> String?, replies: @escaping @MainActor () -> [VoiceReply],
              live: @escaping @MainActor () -> String?, busy: @escaping @MainActor () -> Bool, typing: @escaping @MainActor () -> Bool,
              send: @escaping @MainActor (String) async -> Bool, speech: any VoiceModeSpeech) {
    self.key = key
    self.title = title
    self.chatId = chatId
    self.replies = replies
    self.live = live
    self.busy = busy
    self.typing = typing
    self.send = send
    self.speech = speech
  }
}

public struct CallTranscriptEntry: Identifiable, Equatable, Sendable {
  public enum Speaker: String, Equatable, Sendable {
    case user
    case bot
  }

  public let id: UUID
  public let speaker: Speaker
  public var text: String
  public var isFinal: Bool

  public init(id: UUID = UUID(), speaker: Speaker, text: String, isFinal: Bool) {
    self.id = id
    self.speaker = speaker
    self.text = text
    self.isFinal = isFinal
  }
}

@MainActor @Observable
public final class VoiceModeStore: VoiceSessionEffects {
  public static let minMs = 600.0
  public static let maxUtterance: Duration = .seconds(120)
  public static let tickEvery: Duration = .milliseconds(250)

  public let meter = DictationMeter()
  public private(set) var wanted: String?
  public private(set) var asking = false
  public private(set) var state = VoiceSessionState.idle
  public private(set) var noticeKey: String?
  public private(set) var notice: DictationNotice?
  public private(set) var capState: String?
  public private(set) var destination: String?
  public private(set) var toolStatus: String?
  public private(set) var activeEngine: String?
  public private(set) var callTranscript: [CallTranscriptEntry] = []

  @ObservationIgnored private let address: BotroomAddress
  @ObservationIgnored private let cookie: String
  @ObservationIgnored private let client: VoiceClient
  @ObservationIgnored private let isCurrent: @MainActor () -> Bool
  @ObservationIgnored private let onSignedOut: @MainActor () -> Void
  @ObservationIgnored private let settings: @MainActor () async -> VoicePreferences?
  @ObservationIgnored private let refreshSettings: @MainActor () -> Void
  @ObservationIgnored public var onRealtimeEnded: (@MainActor (_ key: String) -> Void)?
  @ObservationIgnored var context: @MainActor () -> String? = { nil }
  @ObservationIgnored var makeAudio: @MainActor () -> any VoiceModeAudio
  @ObservationIgnored var makeRealtime: (@MainActor (_ chatId: String, _ handlers: RealtimeCallClient.Handlers) -> (any RealtimeCallTransport)?)?
  @ObservationIgnored private let options: VoiceSessionOptions
  @ObservationIgnored private let folder: URL
  @ObservationIgnored private var session: VoiceSession!
  @ObservationIgnored private var audio: (any VoiceModeAudio)?
  @ObservationIgnored private var realtime: (any RealtimeCallTransport)?
  @ObservationIgnored private var callChatId: String?
  @ObservationIgnored private var realtimeTurns = 0
  @ObservationIgnored private var realtimeHeard = false
  @ObservationIgnored private var realtimeCallEngine: String?
  @ObservationIgnored private var capture: VoiceCapture?
  @ObservationIgnored private var target: VoiceModeTarget?
  @ObservationIgnored private var previousTarget: VoiceModeTarget?
  @ObservationIgnored private var turn = 0
  @ObservationIgnored private var upload: Task<Void, Never>?
  @ObservationIgnored private var remoteHangup: Task<Void, Never>?
  @ObservationIgnored private var limit: Task<Void, Never>?
  @ObservationIgnored private var limitClip: DictationClip?
  @ObservationIgnored private var ticking: Task<Void, Never>?
  @ObservationIgnored private var baseline: Set<String> = []
  @ObservationIgnored private var baselineNewest: String?
  @ObservationIgnored private var said = 0
  @ObservationIgnored private var hostSpeech = false
  @ObservationIgnored private var utterances = 0
  @ObservationIgnored private var hidden = false
  @ObservationIgnored private var starting = 0
  @ObservationIgnored private let origin = ContinuousClock.now
  @ObservationIgnored private var ended = false
  @ObservationIgnored private var starts: [ObjectIdentifier: Start] = [:]

  private struct Start {
    weak var owner: AnyObject?
    let action: @MainActor () -> Void
  }

  init(address: BotroomAddress, cookie: String, http: any HTTPClient, isCurrent: @escaping @MainActor () -> Bool,
       onSignedOut: @escaping @MainActor () -> Void, settings: @escaping @MainActor () async -> VoicePreferences?,
       refreshSettings: @escaping @MainActor () -> Void = {}, options: VoiceSessionOptions = VoiceSessionOptions(),
       folder: URL = DictationFolder.voice, makeAudio: @escaping @MainActor () -> any VoiceModeAudio = VoiceModeAudios.device) {
    self.address = address
    self.cookie = cookie
    client = VoiceClient(http: http)
    self.isCurrent = isCurrent
    self.onSignedOut = onSignedOut
    self.settings = settings
    self.refreshSettings = refreshSettings
    self.options = options
    self.makeAudio = makeAudio
    self.folder = folder
    if folder == DictationFolder.voice { DictationFolder.empty(folder) }
    session = VoiceSession(effects: self, options: options)
    session.onChange = { [weak self] state in self?.published(state) }
  }

  public var active: Bool { wanted != nil || state.phase != .idle }
  public func isOn(_ key: String) -> Bool { wanted == key || (target?.key == key && state.phase != .idle) }
  public func notice(for key: String) -> DictationNotice? { noticeKey == key && !isOn(key) ? notice : nil }
  public var detecting: VoiceDetector { session.detecting }
  public var awaitingReply: Bool { session.awaitingReply }

  private var now: Double {
    let elapsed = ContinuousClock.now - origin
    return Double(elapsed.components.seconds) * 1000 + Double(elapsed.components.attoseconds) / 1e15
  }

  public func attach(_ target: VoiceModeTarget, restoresPrevious: Bool = false) {
    if let current = self.target, current.key != target.key {
      if active && wanted != target.key { stop() }
      previousTarget = restoresPrevious ? current : nil
    }
    self.target = target
  }

  public func detach(_ key: String) {
    if previousTarget?.key == key { previousTarget = nil }
    guard target?.key == key else { return }
    if active && wanted == key { stop() }
    target = previousTarget
    previousTarget = nil
  }

  public func startCall(botId: String, chatId: String, muted: Bool = false) {
    let key = "bot:\(botId)"
    if ended { resume() }
    guard isCurrent() else { return }
    if active && wanted == key {
      setHidden(muted)
      return
    }
    if active { stop() }
    starts = starts.filter { $0.value.owner != nil }
    for start in starts.values { start.action() }
    hidden = muted
    callChatId = chatId
    wanted = key
    setNotice(nil, for: key)
    begin(key)
  }

  public func toggle(_ key: String) { request(isOn(key) ? nil : key) }

  public func onStart(_ owner: AnyObject, _ action: @escaping @MainActor () -> Void) {
    starts[ObjectIdentifier(owner)] = Start(owner: owner, action: action)
  }

  public func request(_ key: String?) {
    guard !ended else { return }
    if let key {
      guard isCurrent(), target?.key == key, !active else { return }
      starts = starts.filter { $0.value.owner != nil }
      for start in starts.values { start.action() }
      wanted = key
      setNotice(nil, for: key)
      begin(key)
    } else {
      wanted = nil
      asking = false
      starting += 1
      if realtime != nil {
        shutDown()
        state = .idle
        meter.level = 0
      } else {
        session.stop()
        shutDown()
      }
    }
  }

  public func proceed() {
    guard asking, let key = wanted else { return }
    asking = false
    let mine = starting
    Task {
      let allowed = await audio(for: key).requestPermission()
      guard mine == starting, wanted == key else { return }
      if allowed { await open(key, mine) } else { refuse(key, DictationNotice(message: DictationCopy.denied, action: .systemSettings)) }
    }
  }

  public func dismissNotice(_ key: String) { if noticeKey == key { setNotice(nil, for: key) } }
  public func sendNow() {
    if let realtime { realtime.commit() } else { session.sendNow() }
  }
  public func skip() {
    if let realtime {
      audio?.clearStreamPlayback()
      realtime.bargeIn()
    } else {
      session.skip()
    }
  }
  public func pauseManual() {
    if let realtime {
      realtime.setMuted(true)
      state = VoiceSessionState(phase: .paused, mic: .closed, heard: false, paused: .manual, turns: realtimeTurns, interruptible: false, stopped: nil)
    } else {
      session.pauseManual()
    }
  }
  public func resumeManual() {
    if let realtime {
      realtime.setMuted(false)
      state = VoiceSessionState(phase: .listening, mic: .live, heard: false, paused: nil, turns: realtimeTurns, interruptible: true, stopped: nil)
    } else {
      session.resumeManual()
    }
  }
  public func rewind() { target?.speech.rewind() }
  public func stop() { request(nil) }

  public func setHidden(_ hidden: Bool) {
    self.hidden = hidden
    if let realtime {
      realtime.setMuted(hidden)
    } else {
      session.setHidden(hidden)
    }
  }

  public func changed() {
    guard let target, session.active else { return }
    session.setBusy(target.busy(), at: now)
    session.setTyping(target.typing())
    guard session.awaitingReply else { return }
    let busy = target.busy()
    let text = VoiceReplyFeed.runText(target.replies(), live: target.live(), newestSeen: baselineNewest, seen: baseline)
    guard !text.isEmpty else { return }
    let next = VoiceReplyFeed.nextSpeech(said: said, text: text, done: !busy)
    said = next.said
    if !next.speak.isEmpty { session.say(next.speak) }
  }

  public func speechIdle(for key: String) {
    guard !hostSpeech, wanted == key, state.phase == .speaking, let target, target.key == key else { return }
    if let problem = target.speech.problem { setNotice(Self.speechNotice(problem), for: target.key) }
    session.speechEnded()
  }

  func end() {
    request(nil)
    ended = true
    previousTarget = nil
    notice = nil
    noticeKey = nil
  }

  func resume() { ended = false }

  private func begin(_ key: String) {
    starting += 1
    let mine = starting
    Task {
      let value = await settings()
      guard mine == starting, wanted == key else { return }
      destination = value?.dictationDestination
      capState = value?.speechCapState
      realtimeCallEngine = value?.callEngine
      let resolvedChatId = callChatId ?? target?.chatId()
      let willUseRealtime = audio(for: key).supportsRealtimeStreaming && ((value?.callEngine ?? "call-auto") != "call-classic" || callChatId != nil) && resolvedChatId != nil
      if !willUseRealtime, let problem = value?.dictation.voiceModeProblem {
        return refuse(key, DictationNotice(message: problem, action: .voiceSettings))
      }
      if value?.speechCapState == "reached" { return refuse(key, DictationNotice(message: VoiceModeCopy.speechLimit, action: .usage)) }
      switch audio(for: key).permission {
      case .denied: refuse(key, DictationNotice(message: DictationCopy.denied, action: .systemSettings))
      case .undetermined: asking = true
      case .granted: await open(key, mine)
      }
    }
  }

  private func audio(for key: String) -> any VoiceModeAudio {
    if let audio { return audio }
    let made = makeAudio()
    audio = made
    return made
  }

  private func open(_ key: String, _ mine: Int) async {
    let audio = audio(for: key)
    if audio.supportsRealtimeStreaming, let chatId = callChatId ?? target?.chatId(),
       (realtimeCallEngine ?? "call-auto") != "call-classic" || target == nil {
      await openRealtime(key, mine, chatId: chatId, audio: audio)
      return
    }
    let capture = VoiceCapture(onLevel: { [weak self] level, at in
      Task { @MainActor in self?.heard(level, at: at, detector: .level) }
    }, onSpeech: { [weak self] probability, at in
      Task { @MainActor in self?.heard(probability, at: at, detector: .speech) }
    })
    do throws(DictationRecorderFailure) {
      try await audio.open(capture: { capture.receive($0) }, ended: { [weak self] end in
        Task { @MainActor in self?.audioEnded(end) }
      })
    } catch {
      guard mine == starting, wanted == key else { return }
      let notice: DictationNotice = switch error {
      case .denied: DictationNotice(message: DictationCopy.denied, action: .systemSettings)
      case .noMicrophone: DictationNotice(message: DictationCopy.noMicrophone)
      default: DictationNotice(message: VoiceModeCopy.notStarted)
      }
      return refuse(key, notice)
    }
    guard mine == starting, wanted == key, let target, target.key == key else {
      audio.close()
      return
    }
    self.capture = capture
    session.setHidden(hidden)
    session.setTyping(target.typing())
    session.setBusy(target.busy(), at: now)
    session.start()
    ticking?.cancel()
    ticking = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: Self.tickEvery)
        guard let self, !Task.isCancelled else { return }
        self.session.tick(self.now)
      }
    }
  }

  private func openRealtime(_ key: String, _ mine: Int, chatId: String, audio: any VoiceModeAudio) async {
    let handlers = RealtimeCallClient.Handlers(
      onReady: { [weak self] engine, _, _, _ in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          self.activeEngine = engine
          self.toolStatus = nil
          self.state = VoiceSessionState(phase: .listening, mic: .live, heard: false, paused: nil, turns: self.realtimeTurns, interruptible: true, stopped: nil)
        }
      },
      onPhase: { [weak self] phase in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          if phase == .listening { self.realtimeHeard = false }
          self.state = VoiceSessionState(phase: phase, mic: .live, heard: self.realtimeHeard, paused: nil, turns: self.realtimeTurns, interruptible: true, stopped: nil)
        }
      },
      onAudio: { [weak audio] pcm, rate in
        audio?.enqueuePCM16(pcm, sampleRate: rate)
      },
      onAudioDone: { [weak audio] in
        audio?.finishStreamPlayback()
      },
      onAudioClear: { [weak audio] in
        audio?.clearStreamPlayback()
      },
      onUserTranscript: { [weak self] words, final in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          self.realtimeHeard = true
          if final { self.realtimeTurns += 1 }
          self.recordCallTranscript(speaker: .user, text: words, final: final)
          self.state = VoiceSessionState(phase: self.state.phase, mic: .live, heard: true, paused: nil, turns: self.realtimeTurns, interruptible: true, stopped: nil)
        }
      },
      onAssistantTranscript: { [weak self] words, final in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          self.recordCallTranscript(speaker: .bot, text: words, final: final)
        }
      },
      onToolStatus: { [weak self] label in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          self.toolStatus = label
        }
      },
      onCallEnd: { [weak self] _ in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          self.toolStatus = "Ending call…"
          self.remoteHangup?.cancel()
          self.remoteHangup = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(900))
            guard let self, !Task.isCancelled, mine == self.starting, self.wanted == key else { return }
            self.finishRealtime(key)
          }
        }
      },
      onError: { [weak self] message, fatal in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          let action: DictationNotice.Action? = message.localizedCaseInsensitiveContains("key") || message.localizedCaseInsensitiveContains("Settings") ? .voiceSettings : nil
          self.setNotice(DictationNotice(message: message, action: action), for: key)
          if fatal {
            self.finishRealtime(key)
          }
        }
      },
      onClosed: { [weak self] _ in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          self.finishRealtime(key)
        }
      }
    )

    let client: any RealtimeCallTransport
    if let injected = makeRealtime?(chatId, handlers) {
      client = injected
    } else if let live = RealtimeCallClient(address: address, cookie: cookie, chatId: chatId, handlers: handlers) {
      client = live
    } else {
      return refuse(key, DictationNotice(message: VoiceModeCopy.notStarted))
    }

    do throws(DictationRecorderFailure) {
      try await audio.open(capture: { [weak self, weak client] buffer in
        guard let client else { return }
        let level = client.sendMicBuffer(buffer)
        Task { @MainActor in
          guard let self, self.realtime != nil else { return }
          self.meter.level = level
        }
      }, ended: { [weak self] end in
        Task { @MainActor in
          guard let self, mine == self.starting, self.wanted == key else { return }
          self.audioEnded(end)
          if self.realtime != nil {
            self.finishRealtime(key)
          }
        }
      })
    } catch {
      guard mine == starting, wanted == key else { return }
      let notice: DictationNotice = switch error {
      case .denied: DictationNotice(message: DictationCopy.denied, action: .systemSettings)
      case .noMicrophone: DictationNotice(message: DictationCopy.noMicrophone)
      default: DictationNotice(message: VoiceModeCopy.notStarted)
      }
      return refuse(key, notice)
    }

    guard mine == starting, wanted == key, (callChatId != nil || target?.key == key) else {
      audio.close()
      return
    }

    realtime = client
    realtimeTurns = 0
    realtimeHeard = false
    toolStatus = nil
    callTranscript = []
    state = VoiceSessionState(phase: .listening, mic: .opening, heard: false, paused: nil, turns: 0, interruptible: true, stopped: nil)
    audio.setRate(1.0)
    audio.listen(true)
    client.setMuted(hidden)
    client.start()
  }

  private func finishRealtime(_ key: String) {
    wanted = nil
    shutDown()
    state = .idle
    meter.level = 0
    onRealtimeEnded?(key)
  }

  private func refuse(_ key: String, _ notice: DictationNotice) {
    let wasCall = callChatId != nil
    setNotice(notice, for: key)
    wanted = nil
    asking = false
    shutDown()
    if wasCall {
      onRealtimeEnded?(key)
    }
  }

  private func setNotice(_ notice: DictationNotice?, for key: String) {
    self.notice = notice
    noticeKey = notice == nil ? nil : key
  }

  private func heard(_ level: Double, at: Double, detector: VoiceDetector) {
    guard state.mic != .closed else { return }
    if detector == .level { meter.level = level }
    if session.detecting == detector { session.level(level, at: at) }
  }

  private func audioEnded(_ end: VoiceAudioEnd) {
    guard state.phase != .idle else { return }
    let words = switch end {
    case .interrupted: VoiceModeCopy.interrupted
    case .noMicrophone: DictationCopy.noMicrophone
    case .notStarted: VoiceModeCopy.notStarted
    case .failed: DictationCopy.microphoneFailed
    }
    session.failed(words)
  }

  private func published(_ next: VoiceSessionState) {
    state = next
    if next.mic == .closed { meter.level = 0 }
    guard next.phase == .idle, let key = wanted ?? target?.key else { return }
    wanted = nil
    if let message = next.stopped?.message, notice == nil || noticeKey != key { setNotice(DictationNotice(message: message), for: key) }
    shutDown()
  }

  private func shutDown() {
    turn += 1
    ticking?.cancel()
    ticking = nil
    upload?.cancel()
    upload = nil
    remoteHangup?.cancel()
    remoteHangup = nil
    limit?.cancel()
    limit = nil
    limitClip = nil
    realtime?.close()
    realtime = nil
    callChatId = nil
    realtimeTurns = 0
    realtimeHeard = false
    toolStatus = nil
    activeEngine = nil
    callTranscript = []
    capture?.take(nil)?.discard()
    capture?.detector.close()
    capture = nil
    audio?.close()
    audio = nil
  }

  public func startRecording() {
    turn += 1
    let mine = turn
    guard let capture, let audio else { return }
    let encoder = try? DictationEncoder(folder: folder, onLevel: { _ in })
    capture.take(encoder)?.discard()
    capture.detector.follow(true)
    audio.listen(true)
    limit?.cancel()
    limit = Task { [weak self] in
      try? await Task.sleep(for: Self.maxUtterance)
      guard !Task.isCancelled, let self, mine == self.turn, self.state.mic == .live else { return }
      if self.state.phase == .listening { self.limitClip = try? self.capture?.take(nil)?.finish() }
      self.session.utteranceLimit()
    }
    Task {
      let hearing = await capture.detector.hearing()
      guard mine == turn else { return }
      session.micOpened(hearing ? .speech : .level)
    }
  }

  public func finishRecording() {
    let mine = turn
    limit?.cancel()
    let held = limitClip
    limitClip = nil
    let clip = held ?? (try? capture?.take(nil)?.finish())
    capture?.detector.follow(false)
    audio?.listen(false)
    upload = Task { [weak self] in
      guard let self, mine == self.turn else { return }
      guard let clip, clip.milliseconds >= Self.minMs else { return self.session.transcribed(nil) }
      guard let context = self.context() else { return self.settle(DictationNotice(message: VoiceModeCopy.notReady), mine) }
      let result = await self.client.transcribe(clip, address: self.address, cookie: self.cookie, context: context, chatId: self.target?.chatId())
      guard mine == self.turn, self.isCurrent() else { return }
      self.refreshSettings()
      switch result {
      case .words(let text): self.session.transcribed(text)
      case .signedOut:
        self.request(nil)
        self.onSignedOut()
      case .failed(let failure):
        if failure.code == "too_short" { return self.session.transcribed(nil) }
        let action: DictationNotice.Action? = switch failure.code {
        case "cap_reached": .usage
        case "missing_key", "bad_key", "no_credit": .voiceSettings
        default: nil
        }
        self.settle(DictationNotice(message: failure.message, action: action), mine)
      }
    }
  }

  private func settle(_ notice: DictationNotice, _ mine: Int) {
    guard mine == turn, let key = target?.key else { return }
    setNotice(notice, for: key)
    session.failed(notice.message)
  }

  public func cancelRecording() {
    turn += 1
    limit?.cancel()
    limit = nil
    limitClip = nil
    upload?.cancel()
    upload = nil
    capture?.take(nil)?.discard()
    capture?.detector.follow(false)
    audio?.listen(false)
  }

  public func send(_ text: String) {
    let mine = turn
    guard let target else { return }
    recordCallTranscript(speaker: .user, text: text, final: true)
    let replies = target.replies()
    baseline = Set(replies.map(\.key))
    baselineNewest = replies.last?.key
    said = VoiceReplyFeed.speakableLength(VoiceReplyFeed.runText(replies, live: target.live(), newestSeen: baselineNewest, seen: baseline))
    Task {
      let ok = await target.send(text)
      guard mine == turn else { return }
      session.sent(ok, at: now)
    }
  }

  public func speak(_ text: String) {
    guard let target, let audio else { return }
    recordCallTranscript(speaker: .bot, text: text, final: true)
    utterances += 1
    let id = "voice:\(target.chatId() ?? target.key):\(utterances)"
    bySpeech { target.speech.read(id: id, title: target.title, text: text, chatId: target.chatId(), route: audio) }
    guard !target.speech.reading else { return }
    if let problem = target.speech.problem { setNotice(Self.speechNotice(problem), for: target.key) }
    session.speechEnded()
  }

  public func pauseSpeech() { bySpeech { target?.speech.pause() } }
  public func resumeSpeech() { bySpeech { target?.speech.resume() } }
  public func stopSpeech() { bySpeech { target?.speech.stop() } }

  private func bySpeech(_ action: () -> Void) {
    hostSpeech = true
    defer { hostSpeech = false }
    action()
  }

  private static func speechNotice(_ problem: String) -> DictationNotice {
    DictationNotice(message: problem, action: problem.contains("Settings") ? .voiceSettings : nil)
  }

  func recordCallTranscript(speaker: CallTranscriptEntry.Speaker, text: String, final: Bool) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if let lastIndex = callTranscript.indices.last {
      let last = callTranscript[lastIndex]
      if last.speaker == speaker && !last.isFinal {
        if !trimmed.isEmpty {
          callTranscript[lastIndex].text = trimmed
        }
        callTranscript[lastIndex].isFinal = final
        return
      }
      if !last.isFinal {
        callTranscript[lastIndex].isFinal = true
      }
    }
    guard !trimmed.isEmpty else { return }
    callTranscript.append(CallTranscriptEntry(speaker: speaker, text: trimmed, isFinal: final))
    if callTranscript.count > 40 {
      callTranscript.removeFirst(callTranscript.count - 40)
    }
  }

  #if DEBUG
  public func show(_ state: VoiceSessionState, key: String, asking: Bool = false, notice: DictationNotice? = nil, capState: String? = nil, destination: String? = nil, transcript: [CallTranscriptEntry] = []) {
    wanted = state.phase == .idle && !asking ? nil : key
    self.state = state
    self.asking = asking
    self.capState = capState
    self.destination = destination
    self.callTranscript = transcript
    setNotice(notice, for: key)
    meter.level = state.mic == .live ? 0.55 : 0
  }
  #endif
}
