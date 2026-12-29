import AVFoundation
import BotroomCore
import BotroomDesign
import BotroomFaces
import MediaPlayer
import Observation
import SwiftUI
#if os(iOS)
import UIKit
#endif

private struct ReadAloudBookmark: Codable, Sendable {
  let id: String
  let globalSeconds: Double
  let totalSeconds: Double
  let updatedAt: TimeInterval
}

@MainActor
private enum ReadAloudBookmarks {
  private static let storageKey = "botroom.readAloud.bookmarks.v1"
  private static let maxEntries = 40
  private static let ttl: TimeInterval = 24 * 3600
  private static var cache: [String: ReadAloudBookmark] = loadAll()

  private static func loadAll() -> [String: ReadAloudBookmark] {
    guard let data = UserDefaults.standard.data(forKey: storageKey),
          let decoded = try? JSONDecoder().decode([ReadAloudBookmark].self, from: data) else { return [:] }
    let cutoff = Date().timeIntervalSince1970 - ttl
    var out: [String: ReadAloudBookmark] = [:]
    for entry in decoded where entry.updatedAt >= cutoff { out[entry.id] = entry }
    return out
  }

  private static func persist() {
    let recent = cache.values.sorted { $0.updatedAt > $1.updatedAt }.prefix(maxEntries)
    if let data = try? JSONEncoder().encode(Array(recent)) {
      UserDefaults.standard.set(data, forKey: storageKey)
    }
  }

  static func save(id: String, position: Double, duration: Double) {
    guard position.isFinite, position >= 2 else { return }
    if duration > 0 && duration - position < 2 { return }
    cache[id] = ReadAloudBookmark(id: id, globalSeconds: position, totalSeconds: duration, updatedAt: Date().timeIntervalSince1970)
    persist()
  }

  static func load(id: String) -> ReadAloudBookmark? {
    guard let hit = cache[id] else { return nil }
    if Date().timeIntervalSince1970 - hit.updatedAt >= ttl {
      cache.removeValue(forKey: id)
      persist()
      return nil
    }
    return hit
  }

  static func clear(id: String) {
    if cache.removeValue(forKey: id) != nil { persist() }
  }
}

private enum AudioFinish: Sendable { case finished, failed, jumped }

private final class AudioPlayerFinishDelegate: NSObject, AVAudioPlayerDelegate, @unchecked Sendable {
  var onFinish: (@Sendable (Bool) -> Void)?
  var onDecodeError: (@Sendable () -> Void)?

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    onFinish?(flag)
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: (any Error)?) {
    onDecodeError?()
  }
}

@MainActor @Observable
final class MessageReadAloud {
  private(set) var state = ReadAloudState()
  private(set) var bookmarkRevision = 0
  var messageId: String? { state.messageId }
  var isShown: Bool { state.isActive || state.error != nil }
  private var task: Task<Void, Never>?
  private var ticker: Task<Void, Never>?
  private let speech = AVSpeechSynthesizer()
  private var audio: AVAudioPlayer?
  private var audioDelegate: AudioPlayerFinishDelegate?
  private var audioContinuation: CheckedContinuation<AudioFinish, Never>?
  private var generation = 0
  private var repeats = false
  private weak var room: RoomStore?
  private var route: (any ReadAloudRoute)?
  private var idle: (owner: ObjectIdentifier, action: () -> Void)?
  private var chunkAudio: [Int: Data] = [:]
  private var chunkDurations: [Double] = []
  private(set) var spokenChunks: [String] = []
  private var currentChunk = 0
  private var currentLocalTime = 0.0
  private var pendingJump: (chunk: Int, offset: Double)?
  private var observers: [NSObjectProtocol] = []
  private var remoteBound = false
  private var preserveBookmark = true
  private var pausedByInterruption = false
  #if os(iOS)
  private let session = PlaybackSession(.listen)
  private var resumeTask: Task<Void, Never>?
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid
  #endif

  static let emptyMessage = "There’s nothing to read in that message."

  func isReading(_ id: String) -> Bool { messageId == id }
  var sections: [(index: Int, startSeconds: Double, text: String)] {
    var result: [(Int, Double, String)] = []
    var cursor = 0.0
    for (idx, text) in spokenChunks.enumerated() {
      result.append((idx, cursor, text))
      if idx < chunkDurations.count, chunkDurations[idx].isFinite, chunkDurations[idx] > 0 {
        cursor += chunkDurations[idx]
      }
    }
    return result
  }
  func savedPosition(_ id: String) -> Double? {
    _ = bookmarkRevision
    return ReadAloudBookmarks.load(id: id)?.globalSeconds
  }
  func replyState(_ id: String) -> ReplyReader.State {
    if messageId == id {
      if state.loading || state.preparing { return .loading }
      if state.paused { return .paused }
      return .playing
    }
    if let saved = savedPosition(id), saved >= 5 { return .resume(saved) }
    return .idle
  }

  func onIdle(_ owner: AnyObject, _ action: @escaping () -> Void) { idle = (ObjectIdentifier(owner), action) }
  func dropIdle(_ owner: AnyObject) { if idle?.owner == ObjectIdentifier(owner) { idle = nil } }

  func toggle(_ id: String, markdown: String, title: String, room: RoomStore, chatId: String) {
    if isReading(id) {
      togglePause()
    } else {
      play(id, markdown: markdown, title: title, room: room, chatId: chatId)
    }
  }

  func play(_ id: String, markdown: String, title: String, room: RoomStore, chatId: String?, route: (any ReadAloudRoute)? = nil) {
    let voiceMode = room.voicePreferences.voiceMode
    if route == nil && (voiceMode.active || VoiceAudioOwnership.callKitActive) { return }
    stop()
    if route == nil {
      voiceMode.onStart(self) { [weak self] in
        guard let self, self.route == nil, self.state.isActive else { return }
        self.stop()
      }
    }
    self.room = room
    self.route = route
    self.preserveBookmark = route == nil
    let fallbackText = SpeechText.words(markdown)
    guard !fallbackText.isEmpty else { state.apply(.notice(Self.emptyMessage)); return }
    state.apply(.started(messageId: id, title: title))
    let started = generation
    task = Task { [weak self] in
      do {
        try await self?.read(id: id, markdown: markdown, fallbackText: fallbackText, room: room, chatId: chatId, started: started)
        if let self, started == self.generation { self.stop(clearError: false, completed: true) }
      } catch {
        guard let self, started == self.generation, !Task.isCancelled else { return }
        self.stop(notify: false)
        switch error {
        case ReadAloudFailure.failed(let message): self.state.apply(.notice(message))
        case ReadAloudFailure.signedOut: self.state.apply(.notice("Sign in again to use Listen."))
        default: self.state.apply(.notice("That audio couldn’t be played."))
        }
        self.idle?.action()
      }
    }
  }

  private func read(id: String, markdown: String, fallbackText: String, room: RoomStore, chatId: String?, started: Int) async throws {
    guard started == generation, !Task.isCancelled else { return }
    #if os(iOS)
    if route == nil {
      beginBackgroundTransition()
      try await session.activate()
      guard started == generation, !Task.isCancelled else { return }
      speech.usesApplicationAudioSession = true
      observeInterruptions()
    }
    #endif
    if route == nil { bindRemoteCommands() }
    var spokenText = fallbackText
    if route == nil && SpeechText.needsServerPreparation(markdown) {
      state.apply(.preparing(true))
      let prepared = try? await room.prepareReadAloud(markdown, chatId: chatId, mode: "full")
      guard started == generation, !Task.isCancelled else { return }
      if let prepared, !prepared.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        spokenText = prepared.text
        state.apply(.adapted(prepared.specialBlocks > 0))
      }
      state.apply(.preparing(false))
    }
    let settings = try await room.readAloudSettings()
    guard started == generation, !Task.isCancelled else { return }
    var device = settings.engine == "browser"
    var pieces = device ? Self.devicePieces(spokenText) : SpeechText.pieces(spokenText, first: min(300, settings.maxCharacters), limit: min(1200, settings.maxCharacters))
    guard !pieces.isEmpty else { throw ReadAloudFailure.failed(Self.emptyMessage) }
    chunkAudio = [:]
    spokenChunks = pieces
    chunkDurations = pieces.map { max(1.5, Double($0.count) / 15.0) }
    state.apply(.prepared(chunks: pieces.count, rate: settings.speed))
    var index = 0
    var offset = 0.0
    if preserveBookmark, let saved = ReadAloudBookmarks.load(id: id), saved.globalSeconds >= 2 {
      let located = locate(globalSeconds: saved.globalSeconds)
      index = located.chunk
      offset = located.offset
      state.apply(.resumedFrom(saved.globalSeconds))
    }
    currentChunk = index
    currentLocalTime = offset
    updateTimeline()
    var ahead: (index: Int, task: Task<Result<ReadAloudAudio, ReadAloudFailure>, Never>)?
    defer { ahead?.task.cancel() }
    while index < pieces.count {
      guard started == generation, !Task.isCancelled else { return }
      if let jump = pendingJump {
        pendingJump = nil
        index = jump.chunk
        offset = jump.offset
      }
      currentChunk = index
      currentLocalTime = offset
      updateTimeline()
      try await waitWhilePaused()
      if let jump = pendingJump {
        pendingJump = nil
        index = jump.chunk
        offset = jump.offset
        continue
      }
      if device {
        try await speak(pieces[index], at: index)
        if let jump = pendingJump {
          pendingJump = nil
          index = jump.chunk
          offset = 0
          continue
        }
        offset = 0
        index += 1
        continue
      }
      #if os(iOS)
      if route == nil { beginBackgroundTransition() }
      #endif
      let data: Data
      if let cached = chunkAudio[index] {
        data = cached
      } else {
        state.apply(.fetching(chunk: index))
        let piece = pieces[index]
        let pending = ahead?.index == index ? ahead!.task : Self.fetch(piece, room: room, chatId: chatId)
        if ahead?.index == index { ahead = nil }
        let loaded = await pending.value
        guard started == generation, !Task.isCancelled else { return }
        switch try loaded.get() {
        case .device(let reason):
          device = true
          pieces = Self.devicePieces(pieces[index...].joined(separator: " "))
          spokenChunks = pieces
          chunkAudio = [:]
          chunkDurations = pieces.map { max(1.5, Double($0.count) / 15.0) }
          index = 0
          offset = 0
          state.apply(.prepared(chunks: pieces.count, rate: state.rate))
          state.apply(.notice(reason))
          continue
        case .audio(let fetched):
          chunkAudio[index] = fetched
          data = fetched
        }
      }
      if index + 1 < pieces.count, chunkAudio[index + 1] == nil, ahead?.index != index + 1 {
        ahead?.task.cancel()
        ahead = (index + 1, Self.fetch(pieces[index + 1], room: room, chatId: chatId))
      }
      let outcome = try await playAudio(data, at: index, startOffset: offset)
      if outcome == .jumped, let jump = pendingJump {
        pendingJump = nil
        index = jump.chunk
        offset = jump.offset
        continue
      }
      offset = 0
      index += 1
    }
  }

  private func totalDuration() -> Double {
    chunkDurations.reduce(0) { $0 + ($1.isFinite && $1 > 0 ? $1 : 0) }
  }

  private func globalPosition(chunk: Int, local: Double) -> Double {
    let prefix = chunkDurations.prefix(min(chunk, chunkDurations.count)).reduce(0, +)
    let limit = chunk < chunkDurations.count ? chunkDurations[chunk] : 0
    return prefix + (limit > 0 ? min(limit, max(0, local)) : max(0, local))
  }

  private func locate(globalSeconds: Double) -> (chunk: Int, offset: Double) {
    guard !chunkDurations.isEmpty else { return (0, 0) }
    let total = totalDuration()
    let clamped = max(0, min(max(0, total - 0.05), globalSeconds))
    var cursor = 0.0
    for (idx, dur) in chunkDurations.enumerated() {
      let safeDur = max(0.1, dur)
      if clamped < cursor + safeDur || idx == chunkDurations.count - 1 {
        return (idx, max(0, min(max(0, safeDur - 0.05), clamped - cursor)))
      }
      cursor += safeDur
    }
    return (0, 0)
  }

  private func updateTimeline() {
    let pos = globalPosition(chunk: currentChunk, local: currentLocalTime)
    let dur = totalDuration()
    state.apply(.timeline(position: pos, duration: dur))
    if preserveBookmark, let id = state.messageId {
      ReadAloudBookmarks.save(id: id, position: pos, duration: dur)
    }
    updateNowPlaying()
  }

  private nonisolated static func voice(_ id: String) async -> AVSpeechSynthesisVoice? {
    await Task.detached(priority: .userInitiated) { DeviceVoice(AVSpeechSynthesisVoice(identifier: id)) }.value.voice
  }

  private nonisolated struct DeviceVoice: @unchecked Sendable {
    let voice: AVSpeechSynthesisVoice?
    init(_ voice: AVSpeechSynthesisVoice?) { self.voice = voice }
  }

  private static func devicePieces(_ text: String) -> [String] { SpeechText.pieces(text, first: 160, limit: 240) }

  private static func fetch(_ text: String, room: RoomStore, chatId: String?) -> Task<Result<ReadAloudAudio, ReadAloudFailure>, Never> {
    Task {
      do throws(ReadAloudFailure) { return .success(try await room.readAloudAudio(text, chatId: chatId)) } catch { return .failure(error) }
    }
  }

  private func waitWhilePaused() async throws {
    while state.paused && pendingJump == nil { try await Task.sleep(for: .milliseconds(100)) }
  }

  private func playAudio(_ data: Data, at index: Int, startOffset: Double) async throws -> AudioFinish {
    if let route {
      try await waitWhilePaused()
      state.apply(.playing(chunk: index))
      try await route.play(data, rate: state.rate)
      return .finished
    }
    #if os(iOS)
    try await session.activate()
    #endif
    let player = try await PlaybackSession.prepare(data, rate: state.rate)
    if pendingJump != nil { return .jumped }
    audio = player
    if player.duration > 0 { chunkDurations[index] = player.duration }
    player.rate = Float(min(2, max(0.5, state.rate)))
    let clampedOffset = player.duration > 0 ? min(max(0, player.duration - 0.05), max(0, startOffset)) : 0
    player.currentTime = clampedOffset
    currentLocalTime = clampedOffset
    updateTimeline()
    let delegate = AudioPlayerFinishDelegate()
    audioDelegate = delegate
    player.delegate = delegate
    if !state.paused {
      state.apply(.playing(chunk: index))
      guard player.play() else { throw ReadAloudFailure.failed("That audio couldn’t be played.") }
      #if os(iOS)
      endBackgroundTransition()
      #endif
    }
    startTicker(for: index)
    let result = await withTaskCancellationHandler {
      await withCheckedContinuation { (continuation: CheckedContinuation<AudioFinish, Never>) in
        self.audioContinuation = continuation
        delegate.onFinish = { [weak self] success in
          Task { @MainActor in self?.resolveAudio(success ? .finished : .failed) }
        }
        delegate.onDecodeError = { [weak self] in
          Task { @MainActor in self?.resolveAudio(.failed) }
        }
      }
    } onCancel: {
      Task { @MainActor [weak self] in self?.resolveAudio(.jumped) }
    }
    stopTicker()
    #if os(iOS)
    if route == nil { beginBackgroundTransition() }
    #endif
    audio?.stop()
    audio = nil
    audioDelegate = nil
    if result == .failed { throw ReadAloudFailure.failed("That audio couldn’t be played.") }
    return result
  }

  private func resolveAudio(_ outcome: AudioFinish) {
    guard let continuation = audioContinuation else { return }
    audioContinuation = nil
    continuation.resume(returning: outcome)
  }

  private func startTicker(for index: Int) {
    ticker?.cancel()
    let mine = generation
    ticker = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(250))
        guard let self, mine == self.generation, let player = self.audio else { return }
        if player.isPlaying {
          self.currentChunk = index
          self.currentLocalTime = player.currentTime
          self.updateTimeline()
        }
      }
    }
  }

  private func stopTicker() {
    ticker?.cancel()
    ticker = nil
  }

  private static func stripCaramelAnnotations(_ text: String) -> String {
    text
      .replacingOccurrences(of: "<p:\\d+>", with: " ", options: [.regularExpression, .caseInsensitive])
      .replacingOccurrences(of: "[ \\t]+([,.;:!?])", with: "$1", options: .regularExpression)
      .replacingOccurrences(of: "[ \\t]{2,}", with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func speak(_ text: String, at index: Int) async throws {
    let spoken = Self.stripCaramelAnnotations(text)
    guard !spoken.isEmpty else { return }
    if let route {
      try await waitWhilePaused()
      state.apply(.playing(chunk: index))
      try await route.speak(spoken, voice: UserDefaults.standard.string(forKey: DeviceVoicePreference.key), rate: state.rate)
      return
    }
    repeat {
      repeats = false
      try await waitWhilePaused()
      if pendingJump != nil { return }
      state.apply(.playing(chunk: index))
      let utterance = AVSpeechUtterance(string: spoken)
      if let id = UserDefaults.standard.string(forKey: DeviceVoicePreference.key), !id.isEmpty {
        utterance.voice = await Self.voice(id)
        guard !Task.isCancelled else { return }
      }
      utterance.rate = min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, AVSpeechUtteranceDefaultSpeechRate * Float(state.rate)))
      #if os(iOS)
      try await session.activate()
      #endif
      try await waitWhilePaused()
      try Task.checkCancellation()
      if pendingJump != nil { return }
      speech.speak(utterance)
      try await Task.sleep(for: .milliseconds(100))
      while (speech.isSpeaking || state.paused) && pendingJump == nil { try await Task.sleep(for: .milliseconds(100)) }
    } while repeats && pendingJump == nil
  }

  func pauseForInterruption() {
    guard state.isActive, !state.paused else { return }
    #if os(iOS)
    resumeTask?.cancel()
    resumeTask = nil
    #endif
    if let player = audio {
      currentLocalTime = player.currentTime
      player.pause()
    }
    route?.pausePlayback()
    speech.pauseSpeaking(at: .immediate)
    state.apply(.paused)
    updateTimeline()
  }

  func togglePause() {
    guard state.isActive else { return }
    pausedByInterruption = false
    guard state.paused else { return pauseForInterruption() }
    state.apply(.pauseToggled)
    updateTimeline()
    if let route { return route.resumePlayback() }
    #if os(iOS)
    guard audio != nil || speech.isPaused else { return }
    let started = generation
    resumeTask = Task { [weak self] in
      guard let self, started == self.generation, !Task.isCancelled else { return }
      do {
        try await self.session.activate()
        guard started == self.generation, !self.state.paused, !Task.isCancelled else { return }
        self.resumePlayback()
      } catch {
        guard started == self.generation, !Task.isCancelled else { return }
        self.playbackFailed()
      }
    }
    #else
    resumePlayback()
    #endif
  }

  private func resumePlayback() {
    if let audio, !audio.play() { return playbackFailed() }
    if speech.isPaused { speech.continueSpeaking() }
  }

  private func playbackFailed() {
    stop(notify: false)
    state.apply(.notice("That audio couldn’t be played."))
    idle?.action()
  }

  func seek(by deltaSeconds: Double) {
    guard state.isActive, !chunkDurations.isEmpty, deltaSeconds.isFinite else { return }
    seek(to: state.position + deltaSeconds)
  }

  func seek(to targetSeconds: Double) {
    guard state.isActive, !chunkDurations.isEmpty, targetSeconds.isFinite else { return }
    let target = locate(globalSeconds: targetSeconds)
    state.apply(.resumedFrom(nil))
    if route == nil, target.chunk == currentChunk, let player = audio, pendingJump == nil {
      let limit = player.duration > 0 ? max(0, player.duration - 0.05) : max(0, chunkDurations[target.chunk] - 0.05)
      let clamped = max(0, min(limit, target.offset))
      player.currentTime = clamped
      currentLocalTime = clamped
      updateTimeline()
      return
    }
    pendingJump = target
    currentChunk = target.chunk
    currentLocalTime = target.offset
    updateTimeline()
    if audioContinuation != nil {
      audio?.stop()
      resolveAudio(.jumped)
    } else if speech.isSpeaking {
      speech.stopSpeaking(at: .immediate)
    }
  }

  func restart() {
    if let id = state.messageId {
      ReadAloudBookmarks.clear(id: id)
      bookmarkRevision &+= 1
    }
    seek(to: 0)
  }

  func nextRate() {
    setRate(state.nextRate)
  }

  func setRate(_ rate: Double) {
    guard state.apply(.rate(rate)) else { return }
    audio?.rate = Float(rate)
    route?.setRate(rate)
    if speech.isSpeaking, !state.paused {
      repeats = true
      speech.stopSpeaking(at: .immediate)
    }
    updateNowPlaying()
    Task { [room] in
      if room?.voicePreferences.value == nil { await room?.voicePreferences.refresh() }
      await room?.voicePreferences.set(.speed(rate))
    }
  }

  #if os(iOS)
  private func beginBackgroundTransition() {
    guard backgroundTask == .invalid else { return }
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Botroom read aloud") { [weak self] in
      Task { @MainActor [weak self] in self?.endBackgroundTransition() }
    }
  }

  private func endBackgroundTransition() {
    guard backgroundTask != .invalid else { return }
    let id = backgroundTask
    backgroundTask = .invalid
    UIApplication.shared.endBackgroundTask(id)
  }

  private func observeInterruptions() {
    unobserveInterruptions()
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      let rawType = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      let rawOptions = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
      Task { @MainActor [weak self] in
        guard let self else { return }
        if rawType == AVAudioSession.InterruptionType.began.rawValue {
          self.session.interrupted()
          if self.state.isActive && !self.state.paused {
            self.pausedByInterruption = true
            self.pauseForInterruption()
          }
        } else if rawType == AVAudioSession.InterruptionType.ended.rawValue {
          let shouldResume = AVAudioSession.InterruptionOptions(rawValue: rawOptions).contains(.shouldResume)
          let wasInterrupted = self.pausedByInterruption
          self.pausedByInterruption = false
          if wasInterrupted && shouldResume && self.state.isActive && self.state.paused {
            self.togglePause()
          }
        }
      }
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
      let rawReason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
      Task { @MainActor [weak self] in
        guard let self else { return }
        if rawReason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
          self.pausedByInterruption = false
          self.pauseForInterruption()
        }
      }
    })
  }

  private func unobserveInterruptions() {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers = []
  }
  #endif

  private func bindRemoteCommands() {
    guard !remoteBound else { return }
    remoteBound = true
    #if os(iOS)
    UIApplication.shared.beginReceivingRemoteControlEvents()
    #endif
    let center = MPRemoteCommandCenter.shared()
    center.playCommand.isEnabled = true
    center.pauseCommand.isEnabled = true
    center.togglePlayPauseCommand.isEnabled = true
    center.skipBackwardCommand.isEnabled = true
    center.skipBackwardCommand.preferredIntervals = [30]
    center.skipForwardCommand.isEnabled = true
    center.skipForwardCommand.preferredIntervals = [15]
    center.changePlaybackPositionCommand.isEnabled = true
    center.changePlaybackRateCommand.isEnabled = true
    center.changePlaybackRateCommand.supportedPlaybackRates = ReadAloudState.rates.map { NSNumber(value: $0) }
    center.playCommand.addTarget { [weak self] _ in
      Task { @MainActor [weak self] in if self?.state.paused == true { self?.togglePause() } }
      return .success
    }
    center.pauseCommand.addTarget { [weak self] _ in
      Task { @MainActor [weak self] in if self?.state.paused == false { self?.togglePause() } }
      return .success
    }
    center.togglePlayPauseCommand.addTarget { [weak self] _ in
      Task { @MainActor [weak self] in self?.togglePause() }
      return .success
    }
    center.skipBackwardCommand.addTarget { [weak self] event in
      let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 30
      Task { @MainActor [weak self] in self?.seek(by: -interval) }
      return .success
    }
    center.skipForwardCommand.addTarget { [weak self] event in
      let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 15
      Task { @MainActor [weak self] in self?.seek(by: interval) }
      return .success
    }
    center.changePlaybackPositionCommand.addTarget { [weak self] event in
      guard let pos = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime else { return .commandFailed }
      Task { @MainActor [weak self] in self?.seek(to: pos) }
      return .success
    }
    center.changePlaybackRateCommand.addTarget { [weak self] event in
      guard let rate = (event as? MPChangePlaybackRateCommandEvent)?.playbackRate else { return .commandFailed }
      Task { @MainActor [weak self] in self?.setRate(Double(rate)) }
      return .success
    }
  }

  private func unbindRemoteCommands() {
    guard remoteBound else { return }
    remoteBound = false
    let center = MPRemoteCommandCenter.shared()
    center.playCommand.removeTarget(nil)
    center.pauseCommand.removeTarget(nil)
    center.togglePlayPauseCommand.removeTarget(nil)
    center.skipBackwardCommand.removeTarget(nil)
    center.skipForwardCommand.removeTarget(nil)
    center.changePlaybackPositionCommand.removeTarget(nil)
    center.changePlaybackRateCommand.removeTarget(nil)
    center.playCommand.isEnabled = false
    center.pauseCommand.isEnabled = false
    center.togglePlayPauseCommand.isEnabled = false
    center.skipBackwardCommand.isEnabled = false
    center.skipForwardCommand.isEnabled = false
    center.changePlaybackPositionCommand.isEnabled = false
    center.changePlaybackRateCommand.isEnabled = false
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    MPNowPlayingInfoCenter.default().playbackState = .stopped
    #if os(iOS)
    UIApplication.shared.endReceivingRemoteControlEvents()
    #endif
  }

  private func updateNowPlaying() {
    guard remoteBound, state.isActive else { return }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = [
      MPMediaItemPropertyTitle: state.title.isEmpty ? "Read aloud" : state.title,
      MPMediaItemPropertyArtist: "Botroom",
      MPNowPlayingInfoPropertyElapsedPlaybackTime: state.position,
      MPMediaItemPropertyPlaybackDuration: state.duration,
      MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
      MPNowPlayingInfoPropertyPlaybackRate: state.paused ? 0.0 : state.rate,
    ]
    MPNowPlayingInfoCenter.default().playbackState = state.paused ? .paused : .playing
  }

  #if DEBUG
  func show(_ title: String) {
    state.apply(.started(messageId: "fixture", title: title))
    state.apply(.prepared(chunks: 3, rate: 1.25))
    state.apply(.playing(chunk: 1))
    state.apply(.timeline(position: 28, duration: 75))
  }
  #endif

  func stop(clearError: Bool = true, notify: Bool = true, completed: Bool = false) {
    if preserveBookmark, let id = state.messageId {
      if completed { ReadAloudBookmarks.clear(id: id) }
      else { ReadAloudBookmarks.save(id: id, position: state.position, duration: state.duration) }
      bookmarkRevision &+= 1
    }
    generation &+= 1
    task?.cancel()
    task = nil
    stopTicker()
    resolveAudio(.jumped)
    audio?.stop()
    audio = nil
    audioDelegate = nil
    chunkAudio = [:]
    chunkDurations = []
    spokenChunks = []
    currentChunk = 0
    currentLocalTime = 0
    pendingJump = nil
    repeats = false
    speech.stopSpeaking(at: .immediate)
    let routed = route
    route = nil
    routed?.stopPlayback()
    state.apply(.stopped(clearError: clearError))
    pausedByInterruption = false
    unbindRemoteCommands()
    #if os(iOS)
    unobserveInterruptions()
    endBackgroundTransition()
    resumeTask?.cancel()
    resumeTask = nil
    session.deactivate()
    #endif
    if notify { idle?.action() }
  }
}

struct MessagePlaybackBar: View {
  let player: MessageReadAloud
  @Environment(SettingsRoute.self) private var settingsRoute: SettingsRoute?
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @ReducedMotion private var reduceMotion
  @State private var scrubbing = false
  @State private var scrubDraft = 0.0
  @State private var undoFrom: Double?
  @State private var undoTask: Task<Void, Never>?
  @State private var scriptOpen = false

  private var shownPosition: Double {
    scrubbing ? scrubDraft : min(player.state.duration, player.state.position)
  }

  private var remaining: Double {
    max(0, player.state.duration - shownPosition)
  }

  private var showsContextStrip: Bool {
    player.state.error != nil || player.state.adapted || undoFrom != nil || player.state.resumedFrom != nil
  }

  var body: some View {
    VStack(spacing: 0) {
      if player.isShown {
        controls.transition(reduceMotion ? .opacity : .offset(y: 6).combined(with: .opacity))
      }
    }
    .frame(maxWidth: .infinity)
    .allowsHitTesting(player.isShown)
    .accessibilityHidden(!player.isShown)
    .animation(TactileMotion.change(reduced: reduceMotion), value: player.isShown)
  }

  private var controls: some View {
    Group {
      if !player.state.isActive, player.state.error != nil {
        errorRow
      } else {
        #if os(macOS)
        VStack(spacing: 4) {
          if scriptOpen { scriptDrawer }
          if showsContextStrip { contextRow }
          HStack(spacing: 8) {
            playPauseButton(diameter: 30)
            icon("Rewind 30 seconds", "gobackward.30", "playback.rewind", disabled: player.state.preparing || player.state.duration <= 0) {
              let target = max(0, player.state.position - 30)
              rememberJump(from: player.state.position, to: target)
              player.seek(by: -30)
            }
            icon("Forward 15 seconds", "goforward.15", "playback.forward", disabled: player.state.preparing || player.state.duration <= 0) {
              let target = min(player.state.duration, player.state.position + 15)
              rememberJump(from: player.state.position, to: target)
              player.seek(by: 15)
            }
            scrubberRow
            rateButton
            scriptButton
            stopButton
          }
        }
        #else
        VStack(spacing: 2) {
          if scriptOpen { scriptDrawer }
          if showsContextStrip { contextRow }
          scrubberRow.frame(minHeight: 32)
          transportRow
        }
        #endif
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 6)
    .modifier(PlaybackBarSurface(reduceTransparency: reduceTransparency, expanded: scriptOpen))
    .padding(.horizontal, 16)
    .padding(.bottom, 6)
    .frame(maxWidth: ConversationAppearance.width)
    .frame(maxWidth: .infinity)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Read aloud")
    .accessibilityIdentifier("conversation.playback")
    .onChange(of: player.state.messageId) {
      scrubbing = false
      scriptOpen = false
      clearUndo()
    }
  }

  private var errorRow: some View {
    HStack(spacing: 8) {
      Text(player.state.words)
        .font(Typography.caption)
        .foregroundStyle(Palette.destructive)
        .lineLimit(3)
        .accessibilityIdentifier("playback.status")
      Spacer(minLength: 4)
      if let settingsRoute, player.state.error?.contains("Settings") == true {
        Button("Settings") {
          Haptics.play(.tap)
          settingsRoute.place = .voice
        }
        .font(Typography.caption.weight(.medium))
        .foregroundStyle(Palette.foreground)
        .padding(.horizontal, 10)
        .frame(minHeight: 36)
        .background(Palette.accent, in: Capsule())
        .contentShape(Rectangle())
        .accessibilityIdentifier("playback.settings")
      }
      stopButton
    }
  }

  private var contextRow: some View {
    HStack(spacing: 6) {
      if player.state.adapted {
        Text("Summary")
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .padding(.horizontal, 7)
          .padding(.vertical, 2)
          .background(Palette.accent, in: Capsule())
      }
      if let error = player.state.error {
        Text(error)
          .font(Typography.caption)
          .foregroundStyle(Palette.destructive)
          .lineLimit(2)
          .accessibilityIdentifier("playback.status")
      }
      Spacer(minLength: 4)
      if let undoFrom, player.state.isActive {
        Button("Go back") {
          Haptics.play(.tap)
          clearUndo()
          player.seek(to: undoFrom)
        }
        .font(Typography.caption.weight(.medium))
        .foregroundStyle(Palette.foreground)
        .padding(.horizontal, 9)
        .frame(minHeight: 28)
        .background(Palette.accent, in: Capsule())
        .contentShape(Rectangle())
        .accessibilityIdentifier("playback.undoJump")
      }
      if player.state.isActive, !player.state.preparing, player.state.resumedFrom != nil {
        Button("Start over") {
          Haptics.play(.tap)
          clearUndo()
          player.restart()
        }
        .font(Typography.caption.weight(.medium))
        .foregroundStyle(Palette.muted)
        .padding(.horizontal, 8)
        .frame(minHeight: 28)
        .contentShape(Rectangle())
        .accessibilityIdentifier("playback.restart")
      }
    }
  }

  private var scrubberRow: some View {
    HStack(spacing: 8) {
      if !player.state.preparing, player.state.duration > 0 {
        Text(ReadAloudState.formatClock(shownPosition))
          .font(Typography.caption)
          .monospacedDigit()
          .foregroundStyle(Palette.muted)
        Slider(
          value: Binding(
            get: { shownPosition },
            set: { scrubDraft = $0 }
          ),
          in: 0...max(1, player.state.duration),
          onEditingChanged: { editing in
            if editing {
              scrubDraft = player.state.position
              scrubbing = true
            } else {
              let target = scrubDraft
              scrubbing = false
              rememberJump(from: player.state.position, to: target)
              player.seek(to: target)
            }
          }
        )
        .tint(Palette.foreground)
        .accessibilityLabel("Playback position")
        .accessibilityValue("\(ReadAloudState.formatClock(shownPosition)) of \(ReadAloudState.formatClock(player.state.duration))")
        .accessibilityIdentifier("playback.scrubber")
        Text("−\(ReadAloudState.formatClock(remaining))")
          .font(Typography.caption)
          .monospacedDigit()
          .foregroundStyle(Palette.muted)
      } else {
        Text(player.state.words)
          .font(Typography.caption)
          .foregroundStyle(Palette.muted)
          .lineLimit(1)
          .accessibilityIdentifier("playback.status")
        ProgressView()
          .progressViewStyle(.linear)
          .tint(Palette.foreground)
      }
    }
    .animation(TactileMotion.change(reduced: reduceMotion), value: !player.state.preparing && player.state.duration > 0)
  }

  private var rateButton: some View {
    Menu {
      ForEach(ReadAloudState.rates, id: \.self) { option in
        Button {
          Haptics.play(.selection)
          player.setRate(option)
        } label: {
          if abs(option - player.state.rate) < 0.01 {
            Label(Self.rate(option), systemImage: "checkmark")
          } else {
            Text(Self.rate(option))
          }
        }
      }
    } label: {
      ZStack {
        Text(Self.rate(0.75)).hidden()
        Text(Self.rate(player.state.rate))
          .contentTransition(reduceMotion ? .opacity : .numericText(value: player.state.rate))
          .animation(TactileMotion.change(reduced: reduceMotion), value: player.state.rate)
      }
      .font(Typography.caption.weight(.semibold))
      .monospacedDigit()
      .lineLimit(1)
      .foregroundStyle(Palette.foreground)
      .padding(.horizontal, 9)
      .frame(minWidth: 44, minHeight: 28)
      .background(Palette.accent, in: Capsule())
      .frame(minHeight: controlTarget)
      .contentShape(Rectangle())
    }
    .menuStyle(.borderlessButton)
    .accessibilityLabel("Playback speed \(Self.rate(player.state.rate))")
    .accessibilityIdentifier("playback.rate")
  }

  private var scriptButton: some View {
    Button {
      Haptics.play(.tap)
      withAnimation(TactileMotion.change(reduced: reduceMotion)) { scriptOpen.toggle() }
    } label: {
      Image(systemName: scriptOpen ? "captions.bubble.fill" : "captions.bubble")
        .font(.system(size: controlTarget > 36 ? 15 : 13, weight: .medium))
        .foregroundStyle(scriptOpen ? Palette.foreground : Palette.muted)
        .frame(width: controlTarget, height: controlTarget)
        .contentShape(Rectangle())
    }
    .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: controlTarget > 36 ? 34 : 28))
    .help(scriptOpen ? "Hide spoken script" : "Show spoken script")
    .accessibilityLabel(scriptOpen ? "Hide spoken script" : "Show spoken script")
    .accessibilityIdentifier("playback.script")
    .disabled(player.spokenChunks.isEmpty)
    .opacity(player.spokenChunks.isEmpty ? 0.4 : 1)
    .animation(TactileMotion.change(reduced: reduceMotion), value: player.spokenChunks.isEmpty)
  }

  private var scriptDrawer: some View {
    let items = player.sections
    return VStack(alignment: .leading, spacing: 4) {
      HStack {
        Text(player.state.adapted ? "Spoken summary" : "Spoken script")
          .font(Typography.caption.weight(.medium))
          .foregroundStyle(Palette.muted)
        Spacer()
        Text("\(min(player.state.chunk + 1, max(1, items.count))) / \(items.count)")
          .font(Typography.caption)
          .monospacedDigit()
          .foregroundStyle(Palette.muted)
      }
      .padding(.horizontal, 4)
      ScrollView {
        VStack(alignment: .leading, spacing: 2) {
          ForEach(items, id: \.index) { item in
            let current = item.index == player.state.chunk
            Button {
              Haptics.play(.tap)
              rememberJump(from: player.state.position, to: item.startSeconds)
              player.seek(to: item.startSeconds)
            } label: {
              HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(ReadAloudState.formatClock(item.startSeconds))
                  .font(Typography.caption)
                  .monospacedDigit()
                  .foregroundStyle(Palette.muted)
                Text(item.text)
                  .font(Typography.caption.weight(current ? .semibold : .regular))
                  .foregroundStyle(current ? Palette.foreground : Palette.muted)
                  .multilineTextAlignment(.leading)
                  .frame(maxWidth: .infinity, alignment: .leading)
              }
              .padding(.horizontal, 8)
              .padding(.vertical, 6)
              .background(current ? Palette.accent : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .buttonStyle(.plain)
          }
        }
      }
      .frame(maxHeight: 130)
      Divider()
    }
    .padding(.bottom, 2)
  }

  private var stopButton: some View {
    Button {
      Haptics.play(.soft)
      clearUndo()
      player.stop()
    } label: {
      Image(systemName: player.state.isActive ? "stop.fill" : "xmark")
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(player.state.isActive ? Palette.muted : Palette.muted)
        .frame(width: controlTarget, height: controlTarget)
        .contentShape(Rectangle())
    }
    .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 30))
    .help(player.state.isActive ? "Stop reading" : "Dismiss")
    .accessibilityLabel(player.state.isActive ? "Stop reading" : "Dismiss")
    .accessibilityIdentifier("playback.stop")
  }

  private func playPauseButton(diameter: CGFloat) -> some View {
    Button {
      Haptics.play(.tap)
      player.togglePause()
    } label: {
      Image(systemName: player.state.paused ? "play.fill" : "pause.fill")
        .font(.system(size: diameter > 34 ? 15 : 13, weight: .semibold))
        .foregroundStyle(Palette.primaryForeground)
        .frame(width: diameter, height: diameter)
        .background(Palette.primary, in: Circle())
        .frame(width: controlTarget, height: controlTarget)
        .contentShape(Rectangle())
    }
    .buttonStyle(TactilePressStyle(scale: 0.92))
    .help(player.state.paused ? "Resume reading" : "Pause reading")
    .accessibilityLabel(player.state.paused ? "Resume reading" : "Pause reading")
    .accessibilityIdentifier("playback.pause")
  }

  private var controlTarget: CGFloat {
    #if os(macOS)
    32
    #else
    44
    #endif
  }

  private var transportRow: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 0) {
        HStack(spacing: 2) {
          rateButton
          scriptButton
        }
        Spacer(minLength: 0)
        playbackControls
        Spacer(minLength: 0)
        stopButton
      }
      VStack(spacing: 2) {
        HStack(spacing: 8) {
          rateButton
          scriptButton
          Spacer(minLength: 0)
          stopButton
        }
        playbackControls
      }
    }
  }

  private var playbackControls: some View {
    HStack(spacing: 4) {
      icon("Rewind 30 seconds", "gobackward.30", "playback.rewind", disabled: player.state.preparing || player.state.duration <= 0) {
        let target = max(0, player.state.position - 30)
        rememberJump(from: player.state.position, to: target)
        player.seek(by: -30)
      }
      playPauseButton(diameter: 36)
      icon("Forward 15 seconds", "goforward.15", "playback.forward", disabled: player.state.preparing || player.state.duration <= 0) {
        let target = min(player.state.duration, player.state.position + 15)
        rememberJump(from: player.state.position, to: target)
        player.seek(by: 15)
      }
    }
  }

  private func rememberJump(from start: Double, to target: Double) {
    guard abs(target - start) >= 10 else { return }
    undoFrom = start
    undoTask?.cancel()
    undoTask = Task {
      try? await Task.sleep(for: .seconds(8))
      guard !Task.isCancelled else { return }
      undoFrom = nil
    }
  }

  private func clearUndo() {
    undoTask?.cancel()
    undoTask = nil
    undoFrom = nil
  }

  static func rate(_ rate: Double) -> String { "\(rate.formatted(.number.precision(.fractionLength(0...2))))×" }

  private func icon(_ label: String, _ symbol: String, _ identifier: String, disabled: Bool = false, run: @escaping () -> Void) -> some View {
    Button {
      Haptics.play(.tap)
      run()
    } label: {
      Image(systemName: symbol)
        .font(.system(size: controlTarget > 36 ? 16 : 14, weight: .medium))
        .foregroundStyle(disabled ? Palette.muted.opacity(0.45) : Palette.foreground)
        .frame(width: controlTarget, height: controlTarget)
        .contentShape(Rectangle())
    }
    .disabled(disabled)
    .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: controlTarget > 36 ? 34 : 28))
    .help(label)
    .accessibilityLabel(label)
    .accessibilityIdentifier(identifier)
  }
}

private struct PlaybackBarSurface: ViewModifier {
  let reduceTransparency: Bool
  var expanded = false

  func body(content: Content) -> some View {
    #if os(macOS)
    let radius: CGFloat = expanded ? 18 : 22
    #else
    let radius: CGFloat = 18
    #endif
    let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
    if !reduceTransparency {
      #if os(iOS)
      GlassEffectContainer {
        content.glassEffect(.regular.interactive(), in: shape)
      }
      #else
      content.glassEffect(.regular.interactive(), in: shape)
      #endif
    } else {
      content
        .background(Palette.card, in: shape)
        .overlay(shape.strokeBorder(Palette.border, lineWidth: 0.75))
    }
  }
}

struct ReplyReader {
  enum State: Equatable {
    case idle
    case loading
    case playing
    case paused
    case resume(Double)
  }

  let state: (TranscriptMessage) -> State
  let toggle: (TranscriptMessage) -> Void
  var blocked: () -> Bool = { false }

  func isReading(_ message: TranscriptMessage) -> Bool {
    switch state(message) {
    case .loading, .playing, .paused: return true
    case .idle, .resume: return false
    }
  }

  static func label(_ state: State) -> String {
    switch state {
    case .idle: return "Listen"
    case .loading: return "Preparing audio"
    case .playing: return "Pause reading"
    case .paused: return "Resume reading"
    case .resume(let seconds): return "Resume at \(ReadAloudState.formatClock(seconds))"
    }
  }

  static func symbol(_ state: State) -> String {
    switch state {
    case .idle: return "speaker.wave.2"
    case .loading: return "waveform"
    case .playing: return "pause.fill"
    case .paused, .resume: return "play.fill"
    }
  }

  static func label(_ reading: Bool) -> String { reading ? "Pause reading" : "Listen" }
  static func symbol(_ reading: Bool) -> String { reading ? "pause.fill" : "speaker.wave.2" }
}

struct AutoReadReplies: ViewModifier {
  let conversation: ConversationStore?
  let enabled: Bool
  let read: (TranscriptMessage) -> Void
  @State private var tracker = AutoRead()
  @Environment(\.scenePhase) private var scenePhase

  private struct Key: Equatable { let chatId: String?; let last: String?; let count: Int; let fresh: Bool }

  private var key: Key {
    let replies = conversation?.window?.messages.filter { $0.speaker == .bot && $0.output == nil && $0.failure == nil } ?? []
    return Key(chatId: conversation?.chatId, last: replies.last?.id, count: replies.count, fresh: conversation?.isFresh == true)
  }

  private var visible: Bool {
    #if os(iOS)
    scenePhase == .active
    #else
    scenePhase != .background
    #endif
  }

  func body(content: Content) -> some View {
    content.onChange(of: key, initial: true) {
      guard let conversation, conversation.isFresh, let messages = conversation.window?.messages else { return }
      if let reply = tracker.next(messages, chatId: conversation.chatId), enabled, visible { read(reply) }
    }
  }
}
