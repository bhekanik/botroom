import BotroomCore
import Foundation
import Testing

struct CallingTests {
  @Test func decodesValidVoipPushPayload() {
    let payload: [AnyHashable: Any] = [
      "v": 1,
      "callId": "11111111-2222-3333-4444-555555555555",
      "botName": "PA",
      "expiresAt": 1_800_000_000_000.0,
      "ringReceipt": "0123456789abcdef0123456789abcdef",
    ]
    let push = VoipCallPush.decode(payload: payload)
    #expect(push != nil)
    #expect(push?.callId == "11111111-2222-3333-4444-555555555555")
    #expect(push?.botName == "PA")
    #expect(push?.expiresAt == Date(timeIntervalSince1970: 1_800_000_000))
    #expect(push?.ringReceipt == "0123456789abcdef0123456789abcdef")
  }

  @Test func rejectsMalformedVoipPushPayloads() {
    #expect(VoipCallPush.decode(payload: ["v": 2, "callId": "abc", "botName": "PA", "expiresAt": 1000]) == nil)
    #expect(VoipCallPush.decode(payload: ["v": 1, "callId": "", "botName": "PA", "expiresAt": 1000]) == nil)
    #expect(VoipCallPush.decode(payload: ["v": 1, "callId": "abc", "botName": "   ", "expiresAt": 1000]) == nil)
    #expect(VoipCallPush.decode(payload: ["v": 1, "callId": "abc", "botName": "PA"]) == nil)
  }

  @Test func callUUIDIsDeterministicV5() {
    let first = CallUUID.from(callId: "call-123")
    let second = CallUUID.from(callId: "call-123")
    let other = CallUUID.from(callId: "call-456")
    #expect(first == second)
    #expect(first != other)
    let parts = first.uuidString.split(separator: "-")
    #expect(parts.count == 5)
    #expect(parts[2].hasPrefix("5"))
  }

  @Test func incomingCallRulesAlwaysReportEveryPush() {
    let now = Date(timeIntervalSince1970: 1_700_000_000)
    let valid = VoipCallPush(callId: "call-1", botName: "PA", expiresAt: now.addingTimeInterval(45))

    #expect(IncomingCallRules.decide(push: valid, now: now, phase: .idle, handledCallIds: []) == .ring(valid))
    #expect(IncomingCallRules.decide(push: nil, now: now, phase: .idle, handledCallIds: []) == .reportAndEnd(.invalid))

    let expired = VoipCallPush(callId: "call-2", botName: "PA", expiresAt: now.addingTimeInterval(-1))
    #expect(IncomingCallRules.decide(push: expired, now: now, phase: .idle, handledCallIds: []) == .reportAndEnd(.expired))

    #expect(IncomingCallRules.decide(push: valid, now: now, phase: .idle, handledCallIds: ["call-1"]) == .reportAndEnd(.duplicate))
    #expect(IncomingCallRules.decide(push: valid, now: now, phase: .incoming(callId: "call-1", botName: "PA"), handledCallIds: []) == .reportAndEnd(.duplicate))
    #expect(IncomingCallRules.decide(push: valid, now: now, phase: .connected(callId: "other", botId: "b", botName: "PA", chatId: "c"), handledCallIds: []) == .reportAndEnd(.busy))
  }

  @Test func ringDurationClampsBetweenOneAndFortySeconds() {
    let now = Date(timeIntervalSince1970: 1_700_000_000)
    let fresh = VoipCallPush(callId: "c1", botName: "PA", expiresAt: now.addingTimeInterval(45))
    let late = VoipCallPush(callId: "c2", botName: "PA", expiresAt: now.addingTimeInterval(12))
    let almostExpired = VoipCallPush(callId: "c3", botName: "PA", expiresAt: now.addingTimeInterval(0.2))
    #expect(IncomingCallRules.ringDuration(for: fresh, now: now) == 40)
    #expect(IncomingCallRules.ringDuration(for: late, now: now) == 12)
    #expect(IncomingCallRules.ringDuration(for: almostExpired, now: now) == 1)
  }

  @Test func lockScreenHoldsForUnlockOnlyWhenAppLockIsEnabled() {
    #expect(IncomingCallRules.shouldHoldForUnlock(deviceUnlocked: false, appLockEnabled: false) == false)
    #expect(IncomingCallRules.shouldHoldForUnlock(deviceUnlocked: true, appLockEnabled: false) == false)
    #expect(IncomingCallRules.shouldHoldForUnlock(deviceUnlocked: false, appLockEnabled: true) == true)
    #expect(IncomingCallRules.shouldHoldForUnlock(deviceUnlocked: true, appLockEnabled: true) == false)
  }

  @Test func callStateMachineHandlesLockedAndUnlockedAnswerFlow() {
    var machine = CallStateMachine()
    #expect(machine.phase == .idle)
    let reported = machine.incomingReported(callId: "call-1", botName: "PA")
    #expect(reported)
    let requested = machine.answerRequested()
    #expect(requested)
    let accepted = machine.answerAccepted(botId: "pa", chatId: "chat-1", unlocked: false)
    #expect(accepted)
    #expect(machine.phase == .awaitingUnlock(callId: "call-1", botId: "pa", botName: "PA", chatId: "chat-1"))
    let unlocked = machine.deviceUnlocked()
    #expect(unlocked)
    #expect(machine.phase == .connected(callId: "call-1", botId: "pa", botName: "PA", chatId: "chat-1"))
    machine.reset()
    #expect(machine.phase == .idle)
  }

  @Test func scheduleFormEncodesCallDeliveryOnlyWhenEnabled() throws {
    var form = ScheduleForm(zone: "Europe/London")
    form.kind = .daily
    form.time = "08:30"
    let defaultBody = try form.body()
    if case .object(let fields) = defaultBody {
      #expect(fields["delivery"] == nil)
    } else {
      Issue.record("Expected object WireValue")
    }

    form.callMe = true
    let callBody = try form.body()
    if case .object(let fields) = callBody {
      #expect(fields["delivery"] == .text("call"))
    } else {
      Issue.record("Expected object WireValue")
    }
  }

  @Test func callClockFormatsElapsedDuration() {
    let start = Date(timeIntervalSince1970: 1_700_000_000)
    #expect(CallClock.elapsed(since: start, now: start) == "0:00")
    #expect(CallClock.elapsed(since: start, now: start.addingTimeInterval(65)) == "1:05")
    #expect(CallClock.elapsed(since: start, now: start.addingTimeInterval(3661)) == "1:01:01")
  }

  @Test func callContextCombinesTriggerAndReason() {
    let urgent = CallContext(trigger: .urgent, reason: "Disk full")
    #expect(urgent.summary == "Urgent alert · Disk full")
    let scheduled = CallContext(trigger: .schedule, reason: "   ")
    #expect(scheduled.summary == "Scheduled check-in")
  }

  @Test func voiceAudioOwnershipTracksCallKitState() {
    VoiceAudioOwnership.callKitActive = false
    #expect(VoiceAudioOwnership.callKitActive == false)
    VoiceAudioOwnership.callKitActive = true
    #expect(VoiceAudioOwnership.callKitActive == true)
    VoiceAudioOwnership.callKitActive = false
  }
}
