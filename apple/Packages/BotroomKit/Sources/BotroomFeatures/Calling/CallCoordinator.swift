import AVFoundation
import BotroomCore
import BotroomDesign
import Foundation
import Observation
import os
#if os(iOS)
import CallKit
import PushKit
import UIKit
#endif

public enum LiveCallActivityPhase: String, Equatable, Sendable {
  case connecting
  case live
  case muted
  case ended
}

public struct EndedCallSummary: Equatable, Sendable {
  public let callId: String
  public let botId: String
  public let botName: String
  public let chatId: String?
  public let trigger: CallReason?
  public let reason: String?
  public let durationSeconds: Int
  public let endedAt: Date
}

@MainActor
@Observable
public final class CallCoordinator: NSObject {
  public private(set) static weak var installed: CallCoordinator?

  public private(set) var machine = CallStateMachine()
  public private(set) var context = CallContext()
  public private(set) var lastEndedCall: EndedCallSummary?
  public private(set) var isMuted = false
  public private(set) var lastError: String?
  public private(set) var pendingVoiceBotId: String?
  public private(set) var isAudioActivated = false

  public var activeBotId: String? {
    switch machine.phase {
    case .outgoing(_, let botId, _), .awaitingUnlock(_, let botId, _, _), .connected(_, let botId, _, _): botId
    case .idle, .incoming, .answering: nil
    }
  }

  public var activeBotName: String? {
    switch machine.phase {
    case .idle: nil
    case .incoming(_, let name), .outgoing(_, _, let name), .answering(_, let name),
         .awaitingUnlock(_, _, let name, _), .connected(_, _, let name, _): name
    }
  }

  public var activeChatId: String? {
    switch machine.phase {
    case .awaitingUnlock(_, _, _, let chatId), .connected(_, _, _, let chatId): chatId
    case .idle, .incoming, .outgoing, .answering: nil
    }
  }

  public var isCallActive: Bool { machine.phase.isLive }
  public var isConnected: Bool {
    if case .connected = machine.phase { return true }
    return false
  }
  public var isAwaitingUnlock: Bool {
    if case .awaitingUnlock = machine.phase { return true }
    return false
  }
  public var isConnecting: Bool {
    switch machine.phase {
    case .outgoing, .answering: true
    default: false
    }
  }

  public var onStartVoiceMode: (@MainActor (_ botId: String, _ chatId: String) -> Void)?
  public var onStopVoiceMode: (@MainActor () -> Void)?
  public var onMuteChange: (@MainActor (_ muted: Bool) -> Void)?
  public var onLiveActivityChange: (@MainActor (_ botName: String, _ triggerLabel: String?, _ phase: LiveCallActivityPhase, _ startedAt: Date?) -> Void)?

  nonisolated static let logger = Logger(subsystem: "xyz.planetaryescape.Botroom", category: "call")

  @ObservationIgnored private let account: AccountStore
  @ObservationIgnored private weak var notifications: NotificationCoordinator?
  @ObservationIgnored private let client: CallsClient
  @ObservationIgnored private let isAppLockEnabled: @MainActor () -> Bool
  @ObservationIgnored private let isProtectedDataAvailable: @MainActor () -> Bool
  @ObservationIgnored private var handledCallIds: [String] = []
  @ObservationIgnored private var ringTimeoutTask: Task<Void, Never>?
  @ObservationIgnored private var unlockObserver: NSObjectProtocol?
  @ObservationIgnored private var synthesizer: AVSpeechSynthesizer?
  @ObservationIgnored private var waitingForAudioTarget: (botId: String, chatId: String)?
  #if os(iOS)
  @ObservationIgnored private var pushRegistry: PKPushRegistry?
  @ObservationIgnored private var provider: CXProvider?
  @ObservationIgnored private let callController = CXCallController()
  @ObservationIgnored private var callUUID: UUID?
  @ObservationIgnored private var bluetoothOutputAtCallStart: String?
  #endif

  public init(
    account: AccountStore,
    notifications: NotificationCoordinator? = nil,
    client: CallsClient = CallsClient(),
    isAppLockEnabled: (@MainActor () -> Bool)? = nil,
    isProtectedDataAvailable: (@MainActor () -> Bool)? = nil
  ) {
    self.account = account
    self.notifications = notifications
    self.client = client
    self.isAppLockEnabled = isAppLockEnabled ?? {
      AppLockCoordinator.installed?.enabled ?? UserDefaults.standard.bool(forKey: AppLockPolicy.storageKey)
    }
    self.isProtectedDataAvailable = isProtectedDataAvailable ?? {
      #if os(iOS)
      UIApplication.shared.isProtectedDataAvailable
      #else
      true
      #endif
    }
    super.init()
  }

  public func install() {
    Self.installed = self
    #if os(iOS)
    installCallKitAndPushKit()
    #endif
  }

  public func bindVoice(to rooms: RoomHub) {
    onStartVoiceMode = { [weak self, weak rooms] botId, chatId in
      guard let self, let rooms, let room = rooms.ensureRoomForCall() else {
        Self.logger.error("Could not start call voice: no signed-in room available")
        return
      }
      room.voicePreferences.activateForCall()
      let voiceMode = room.voicePreferences.voiceMode
      let expectedKey = "bot:\(botId)"
      voiceMode.onRealtimeEnded = { [weak self] endedKey in
        guard let self, endedKey == expectedKey, self.activeBotId == botId, self.isConnected else { return }
        self.endCall()
      }
      voiceMode.startCall(botId: botId, chatId: chatId, muted: self.isMuted)
    }
    onStopVoiceMode = { [weak rooms] in
      rooms?.room?.voicePreferences.voiceMode.stop()
    }
    onMuteChange = { [weak rooms] muted in
      rooms?.room?.voicePreferences.voiceMode.setHidden(muted)
    }
  }

  public func dismissError() {
    lastError = nil
  }

  public func dismissLastEndedCall() {
    lastEndedCall = nil
  }

  public func consumePendingVoiceStart(botId: String) -> Bool {
    guard pendingVoiceBotId == botId else { return false }
    pendingVoiceBotId = nil
    return true
  }

  public func openVoiceMode(botId: String, chatId: String?) {
    if let chatId {
      notifications?.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
      startConnectedVoice(botId: botId, chatId: chatId)
    } else {
      pendingVoiceBotId = botId
      notifications?.pendingLink = .bot(botId: botId)
    }
  }

  public func startOutgoingCall(botId: String, botName: String, chatId: String?) async -> Bool {
    lastError = nil
    lastEndedCall = nil
    guard !machine.phase.isLive else {
      lastError = "Another call is already active."
      Haptics.play(.error)
      return false
    }
    guard let signIn = account.storedSignIn() else {
      lastError = "Sign in to place a call."
      Haptics.play(.error)
      return false
    }
    guard machine.startOutgoing(botId: botId, botName: botName) else { return false }
    context = CallContext(trigger: .userCall)
    onLiveActivityChange?(botName, nil, .connecting, nil)
    #if os(iOS)
    if let provider {
      VoiceAudioOwnership.callKitActive = true
      let uuid = UUID()
      callUUID = uuid
      let action = CXStartCallAction(call: uuid, handle: CXHandle(type: .generic, value: CallHandle.opaque(botId: botId)))
      action.contactIdentifier = botName
      let transaction = CXTransaction(action: action)
      let started = await requestTransaction(transaction)
      if !started {
        provider.reportCall(with: uuid, endedAt: nil, reason: .failed)
        resetLocal()
        lastError = "Could not start the call on this iPhone."
        Haptics.play(.error)
        return false
      }
    }
    #endif
    let deviceId = notifications?.registeredDeviceId(for: signIn.profile)
    switch await client.start(botId: botId, chatId: chatId, deviceId: deviceId, at: signIn.profile.address, cookie: signIn.cookie) {
    case .success(let record):
      let connectedAt = Date()
      machine.outgoingAdmitted(callId: record.id, chatId: record.chatId)
      context = CallContext(
        trigger: CallReason(rawValue: record.trigger) ?? .userCall,
        reason: record.reason,
        connectedAt: connectedAt
      )
      #if os(iOS)
      if let uuid = callUUID {
        provider?.reportOutgoingCall(with: uuid, connectedAt: connectedAt)
      }
      #endif
      Haptics.play(.impact)
      onLiveActivityChange?(botName, context.trigger?.bannerTitle, .live, connectedAt)
      beginConnectedVoice(botId: record.botId, chatId: record.chatId)
      return true
    case .failure(let error):
      #if os(iOS)
      if let uuid = callUUID {
        provider?.reportCall(with: uuid, endedAt: nil, reason: .failed)
      }
      #endif
      resetLocal()
      switch error {
      case .conflict: lastError = "Another call is already active on your account."
      case .signedOut: lastError = "Sign in again to place a call."
      case .offline: lastError = "You appear to be offline. Check your connection and try again."
      case .unreachable, .notBotroom, .unavailable: lastError = "Could not reach Botroom. Check your connection and try again."
      case .refused, .muteRefused: lastError = "Botroom could not start this call right now."
      }
      Haptics.play(.error)
      return false
    }
  }

  public func setMuted(_ muted: Bool) {
    guard isCallActive, isMuted != muted else { return }
    #if os(iOS)
    if let uuid = callUUID, provider != nil {
      let action = CXSetMutedCallAction(call: uuid, muted: muted)
      isMuted = muted
      onMuteChange?(muted)
      notifyMuteLiveActivity()
      Task { _ = await requestTransaction(CXTransaction(action: action)) }
      return
    }
    #endif
    isMuted = muted
    onMuteChange?(muted)
    notifyMuteLiveActivity()
  }

  private func notifyMuteLiveActivity() {
    guard isConnected, let name = activeBotName else { return }
    onLiveActivityChange?(name, context.trigger?.bannerTitle, isMuted ? .muted : .live, context.connectedAt)
  }

  public func endCall() {
    guard isCallActive else { return }
    #if os(iOS)
    if let uuid = callUUID, provider != nil {
      let action = CXEndCallAction(call: uuid)
      Task {
        let ok = await requestTransaction(CXTransaction(action: action))
        if !ok { await finishActiveCall(reportToCallKit: CXCallEndedReason.remoteEnded) }
      }
      return
    }
    #endif
    Task { await finishActiveCall(reportToCallKit: nil) }
  }

  public func setVoipPushesEnabled(_ enabled: Bool) {
    #if os(iOS)
    pushRegistry?.desiredPushTypes = enabled ? [.voIP] : []
    #endif
  }

  private func beginConnectedVoice(botId: String, chatId: String) {
    notifications?.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
    #if os(iOS)
    if provider != nil && !isAudioActivated {
      Self.logger.info("Deferring voice start until CallKit audio session activates")
      waitingForAudioTarget = (botId, chatId)
      return
    }
    #endif
    waitingForAudioTarget = nil
    startConnectedVoice(botId: botId, chatId: chatId)
  }

  private func startConnectedVoice(botId: String, chatId: String) {
    if let onStartVoiceMode {
      pendingVoiceBotId = nil
      Self.logger.info("Starting voice mode directly for connected call")
      onStartVoiceMode(botId, chatId)
    } else {
      Self.logger.warning("onStartVoiceMode not wired; deferring to pendingVoiceBotId")
      pendingVoiceBotId = botId
    }
  }

  private func finishActiveCall(reportToCallKit reason: Any?) async {
    let phase = machine.phase
    let callId = phase.callId
    let callContext = context
    if case .connected(let endedCallId, let botId, let botName, let chatId) = phase, let started = callContext.connectedAt {
      let elapsed = max(1, Int(Date().timeIntervalSince(started).rounded()))
      lastEndedCall = EndedCallSummary(
        callId: endedCallId,
        botId: botId,
        botName: botName,
        chatId: chatId,
        trigger: callContext.trigger,
        reason: callContext.reason,
        durationSeconds: elapsed,
        endedAt: Date()
      )
    }
    onStopVoiceMode?()
    resetLocal()
    #if os(iOS)
    if let uuid = callUUID, let endReason = reason as? CXCallEndedReason {
      provider?.reportCall(with: uuid, endedAt: nil, reason: endReason)
    }
    callUUID = nil
    #endif
    guard let callId, let signIn = account.storedSignIn() else { return }
    let deviceId = notifications?.registeredDeviceId(for: signIn.profile)
    if case .incoming = phase {
      _ = await client.decline(callId: callId, deviceId: deviceId, at: signIn.profile.address, cookie: signIn.cookie)
    } else {
      _ = await client.end(callId: callId, reason: "completed", at: signIn.profile.address, cookie: signIn.cookie)
    }
  }

  private func resetLocal() {
    ringTimeoutTask?.cancel()
    ringTimeoutTask = nil
    if let unlockObserver {
      NotificationCenter.default.removeObserver(unlockObserver)
      self.unlockObserver = nil
    }
    synthesizer?.stopSpeaking(at: .immediate)
    waitingForAudioTarget = nil
    pendingVoiceBotId = nil
    isMuted = false
    isAudioActivated = false
    context = CallContext()
    VoiceAudioOwnership.callKitActive = false
    machine.reset()
    onLiveActivityChange?("", nil, .ended, nil)
  }

  #if os(iOS)
  private func installCallKitAndPushKit() {
    #if !targetEnvironment(simulator)
    if provider == nil {
      let config = CXProviderConfiguration()
      config.supportsVideo = false
      config.maximumCallGroups = 1
      config.maximumCallsPerCallGroup = 1
      config.supportedHandleTypes = [.generic]
      config.includesCallsInRecents = false
      let created = CXProvider(configuration: config)
      created.setDelegate(self, queue: nil)
      provider = created
    }
    #endif
    if pushRegistry == nil {
      let registry = PKPushRegistry(queue: .main)
      registry.delegate = self
      registry.desiredPushTypes = [.voIP]
      pushRegistry = registry
    }
  }

  public func receiveVoipPush(_ payload: [AnyHashable: Any], completion: () -> Void) {
    defer { completion() }
    let push = VoipCallPush.decode(payload: payload)
    let decision = IncomingCallRules.decide(
      push: push,
      now: Date(),
      phase: machine.phase,
      handledCallIds: Set(handledCallIds)
    )
    switch decision {
    case .ring(let valid):
      ringIncoming(valid)
    case .reportAndEnd(let reason):
      let uuid = push.map { CallUUID.from(callId: $0.callId) } ?? UUID()
      let name = push?.botName ?? "Botroom"
      reportIncoming(uuid: uuid, callerName: name, handle: "bot:ignored") { [weak self] error in
        guard error == nil else { return }
        self?.provider?.reportCall(with: uuid, endedAt: nil, reason: reason == .invalid ? .failed : .remoteEnded)
      }
    }
  }

  private func ringIncoming(_ push: VoipCallPush) {
    guard machine.incomingReported(callId: push.callId, botName: push.botName) else { return }
    VoiceAudioOwnership.callKitActive = true
    handledCallIds.append(push.callId)
    if handledCallIds.count > 20 { handledCallIds.removeFirst() }
    let uuid = CallUUID.from(callId: push.callId)
    callUUID = uuid
    let duration = IncomingCallRules.ringDuration(for: push, now: Date())
    reportIncoming(uuid: uuid, callerName: push.botName, handle: CallHandle.opaque(botId: push.callId)) { [weak self] error in
      guard let self else { return }
      if let receipt = push.ringReceipt, let address = self.account.storedAddress {
        let receiptStatus = error == nil ? "rang" : "failed"
        let errorMessage = error?.localizedDescription
        Task {
          _ = await self.client.sendRingReceipt(
            callId: push.callId,
            ringReceipt: receipt,
            status: receiptStatus,
            error: errorMessage,
            at: address
          )
        }
      }
      guard case .incoming(let activeId, _) = self.machine.phase, activeId == push.callId else { return }
      if error != nil {
        self.resetLocal()
        self.callUUID = nil
        return
      }
      self.beginRinging(push, for: duration)
    }
  }

  private func beginRinging(_ push: VoipCallPush, for duration: TimeInterval) {
    Task {
      guard let signIn = account.storedSignIn() else {
        await finishActiveCall(reportToCallKit: CXCallEndedReason.remoteEnded)
        return
      }
      let deviceId = notifications?.registeredDeviceId(for: signIn.profile)
      _ = await client.reportRinging(callId: push.callId, deviceId: deviceId, at: signIn.profile.address, cookie: signIn.cookie)
    }
    ringTimeoutTask?.cancel()
    ringTimeoutTask = Task {
      try? await Task.sleep(for: .seconds(duration))
      guard !Task.isCancelled, case .incoming(let activeId, _) = machine.phase, activeId == push.callId else { return }
      let signIn = account.storedSignIn()
      let deviceId = signIn.flatMap { notifications?.registeredDeviceId(for: $0.profile) }
      if let uuid = callUUID {
        provider?.reportCall(with: uuid, endedAt: nil, reason: .unanswered)
      }
      resetLocal()
      callUUID = nil
      if let signIn {
        _ = await client.unanswered(callId: push.callId, deviceId: deviceId, at: signIn.profile.address, cookie: signIn.cookie)
      }
    }
  }

  func answerIncoming() async {
    guard case .incoming(let callId, let botName) = machine.phase, machine.answerRequested() else { return }
    ringTimeoutTask?.cancel()
    guard let signIn = account.storedSignIn() else {
      Self.logger.error("Cannot answer incoming call: no stored sign-in available")
      speakOffline("Can't reach Botroom. Check that you are signed in.")
      await finishActiveCall(reportToCallKit: CXCallEndedReason.failed)
      return
    }
    let deviceId = notifications?.registeredDeviceId(for: signIn.profile) ?? UUID().uuidString.lowercased()
    switch await client.answer(callId: callId, deviceId: deviceId, at: signIn.profile.address, cookie: signIn.cookie) {
    case .success(let reply):
      switch reply.outcome {
      case "accepted":
        let holdForUnlock = IncomingCallRules.shouldHoldForUnlock(
          deviceUnlocked: isProtectedDataAvailable(),
          appLockEnabled: isAppLockEnabled()
        )
        Self.logger.info("Incoming call accepted (holdForUnlock=\(holdForUnlock, privacy: .public), audioActivated=\(self.isAudioActivated, privacy: .public))")
        machine.answerAccepted(botId: reply.call.botId, chatId: reply.call.chatId, unlocked: !holdForUnlock)
        context = CallContext(
          trigger: CallReason(rawValue: reply.call.trigger),
          reason: reply.call.reason,
          connectedAt: Date()
        )
        onLiveActivityChange?(botName, context.trigger?.bannerTitle, .live, context.connectedAt)
        if !holdForUnlock {
          beginConnectedVoice(botId: reply.call.botId, chatId: reply.call.chatId)
        } else {
          speakOffline("It's \(botName). Unlock your iPhone to hear it.")
          waitForUnlock(botId: reply.call.botId, chatId: reply.call.chatId)
        }
      case "already_answered":
        await finishActiveCall(reportToCallKit: CXCallEndedReason.answeredElsewhere)
      default:
        await finishActiveCall(reportToCallKit: CXCallEndedReason.remoteEnded)
      }
    case .failure:
      Self.logger.error("Incoming call answer request failed")
      speakOffline("Can't reach Botroom. Check that Tailscale is on.")
      await finishActiveCall(reportToCallKit: CXCallEndedReason.failed)
    }
  }

  private func waitForUnlock(botId: String, chatId: String) {
    if let unlockObserver { NotificationCenter.default.removeObserver(unlockObserver) }
    unlockObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.protectedDataDidBecomeAvailableNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.resumeAfterUnlock(botId: botId, chatId: chatId)
      }
    }
    if isProtectedDataAvailable() {
      resumeAfterUnlock(botId: botId, chatId: chatId)
    }
  }

  private func resumeAfterUnlock(botId: String, chatId: String) {
    guard machine.deviceUnlocked() else { return }
    if let observer = unlockObserver {
      NotificationCenter.default.removeObserver(observer)
      unlockObserver = nil
    }
    synthesizer?.stopSpeaking(at: .immediate)
    context = CallContext(trigger: context.trigger, reason: context.reason, connectedAt: Date())
    beginConnectedVoice(botId: botId, chatId: chatId)
  }

  private func speakOffline(_ text: String) {
    let synth = synthesizer ?? AVSpeechSynthesizer()
    synthesizer = synth
    synth.stopSpeaking(at: .immediate)
    synth.speak(AVSpeechUtterance(string: text))
  }

  private func reportIncoming(uuid: UUID, callerName: String, handle: String, completion: @escaping @MainActor (Error?) -> Void) {
    guard let provider else {
      completion(nil)
      return
    }
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: handle)
    update.localizedCallerName = callerName
    update.hasVideo = false
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    provider.reportNewIncomingCall(with: uuid, update: update) { error in
      Task { @MainActor in completion(error) }
    }
  }

  private func requestTransaction(_ transaction: CXTransaction) async -> Bool {
    await withCheckedContinuation { continuation in
      callController.request(transaction) { error in
        continuation.resume(returning: error == nil)
      }
    }
  }

  private func configureAudioSession(_ session: AVAudioSession = .sharedInstance(), captureBluetooth: Bool = false) {
    if captureBluetooth {
      bluetoothOutputAtCallStart = session.currentRoute.outputs.first {
        $0.portType == .bluetoothA2DP || $0.portType == .bluetoothHFP
      }?.portName
    }
    try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP])
  }

  private func restoreActiveBluetoothOutput(_ session: AVAudioSession) {
    defer { bluetoothOutputAtCallStart = nil }
    guard let previousName = bluetoothOutputAtCallStart else { return }
    let inputs = session.currentRoute.inputs
    let outputs = session.currentRoute.outputs
    guard !inputs.contains(where: { $0.portType == .bluetoothHFP }) || !outputs.contains(where: { $0.portType == .bluetoothHFP }) else { return }
    let headsets = session.availableInputs?.filter { $0.portType == .bluetoothHFP } ?? []
    guard let selected = headsets.first(where: { $0.portName == previousName }) ?? (headsets.count == 1 ? headsets.first : nil) else {
      return
    }
    try? session.setPreferredInput(selected)
  }
  #endif
}

#if os(iOS)
extension CallCoordinator: @preconcurrency PKPushRegistryDelegate {
  public func pushRegistry(_: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    guard type == .voIP else { return }
    let token = PushRegistrar.hex(credentials.token)
    notifications?.didRegisterVoipToken(token)
  }

  public func pushRegistry(_: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    guard type == .voIP else { return }
    notifications?.didRegisterVoipToken(nil)
  }

  public func pushRegistry(
    _: PKPushRegistry,
    didReceiveIncomingPushWith payload: PKPushPayload,
    for _: PKPushType,
    completion: @escaping () -> Void
  ) {
    receiveVoipPush(payload.dictionaryPayload, completion: completion)
  }
}

extension CallCoordinator: @preconcurrency CXProviderDelegate {
  public func providerDidReset(_: CXProvider) {
    Task { await finishActiveCall(reportToCallKit: nil) }
  }

  public func provider(_: CXProvider, perform action: CXAnswerCallAction) {
    guard action.callUUID == callUUID else {
      action.fail()
      return
    }
    configureAudioSession(captureBluetooth: true)
    action.fulfill()
    Task { await answerIncoming() }
  }

  public func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    configureAudioSession(captureBluetooth: true)
    provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: Date())
    action.fulfill()
  }

  public func provider(_: CXProvider, perform action: CXSetMutedCallAction) {
    guard action.callUUID == callUUID else {
      action.fail()
      return
    }
    isMuted = action.isMuted
    onMuteChange?(action.isMuted)
    notifyMuteLiveActivity()
    action.fulfill()
  }

  public func provider(_: CXProvider, perform action: CXEndCallAction) {
    guard action.callUUID == callUUID else {
      action.fulfill()
      return
    }
    Task {
      await finishActiveCall(reportToCallKit: nil)
      action.fulfill()
    }
  }

  public func provider(_: CXProvider, didActivate session: AVAudioSession) {
    Self.logger.info("CallKit activated audio session")
    configureAudioSession(session)
    restoreActiveBluetoothOutput(session)
    isAudioActivated = true
    if let target = waitingForAudioTarget {
      waitingForAudioTarget = nil
      startConnectedVoice(botId: target.botId, chatId: target.chatId)
    }
  }

  public func provider(_: CXProvider, didDeactivate _: AVAudioSession) {
    Self.logger.info("CallKit deactivated audio session")
    isAudioActivated = false
    VoiceAudioOwnership.callKitActive = false
    onStopVoiceMode?()
  }
}
#endif
