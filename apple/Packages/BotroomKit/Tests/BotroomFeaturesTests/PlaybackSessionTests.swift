import BotroomCore
import Foundation
import Testing
import os
@testable import BotroomFeatures

@MainActor @Suite(.serialized)
struct PlaybackSessionTests {
  private func drainQueue() async {
    await withCheckedContinuation { done in
      VoiceAudioOwnership.sessionQueue.async { done.resume() }
    }
  }

  @Test func stopDuringActivationCannotResumeTheOldSound() async throws {
    let (started, signal) = AsyncStream.makeStream(of: Void.self)
    let gate = DispatchSemaphore(value: 0)
    let events = OSAllocatedUnfairLock(initialState: [String]())
    let session = PlaybackSession {
      events.withLock { $0.append(Thread.isMainThread ? "blocked" : "start") }
      signal.yield()
      _ = gate.wait(timeout: .now() + 2)
    } end: {
      events.withLock { $0.append(Thread.isMainThread ? "blocked" : "stop") }
    }
    let old = Task { try await session.activate() }
    var iterator = started.makeAsyncIterator()
    await iterator.next()
    session.deactivate()
    gate.signal()
    await #expect(throws: CancellationError.self) { try await old.value }
    await drainQueue()
    #expect(events.withLock { $0 } == ["start", "stop"])
  }

  @Test func aLateStopLeavesTheNextPlayerAlone() async throws {
    let events = OSAllocatedUnfairLock(initialState: [String]())
    let first = PlaybackSession {
      events.withLock { $0.append("listen") }
    } end: {
      events.withLock { $0.append("stop listen") }
    }
    let second = PlaybackSession {
      events.withLock { $0.append("preview") }
    } end: {
      events.withLock { $0.append("stop preview") }
    }
    try await first.activate()
    try await first.activate()
    first.interrupted()
    try await first.activate()
    try await second.activate()
    first.deactivate()
    second.deactivate()
    second.deactivate()
    await drainQueue()
    #expect(events.withLock { $0 } == ["listen", "listen", "preview", "stop preview"])
  }

  @Test func aFailedStartReleasesItsSessionAndCanRetry() async throws {
    struct Unavailable: Error {}
    let attempt = OSAllocatedUnfairLock(initialState: 0)
    let stops = OSAllocatedUnfairLock(initialState: 0)
    let session = PlaybackSession {
      if attempt.withLock({ $0 += 1; return $0 }) == 1 { throw Unavailable() }
    } end: {
      stops.withLock { $0 += 1 }
    }
    await #expect(throws: Unavailable.self) { try await session.activate() }
    try await session.activate()
    session.deactivate()
    await drainQueue()
    #expect(stops.withLock { $0 } == 2)
  }
}
