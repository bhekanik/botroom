import Foundation
import Network
import os

public final class NetworkReachability: @unchecked Sendable {
  public static let shared = NetworkReachability()

  private let monitor = NWPathMonitor()
  private let queue = DispatchQueue(label: "xyz.planetaryescape.Botroom.reachability", qos: .utility)
  private let lock = OSAllocatedUnfairLock(initialState: State())

  private struct State {
    var satisfied = true
    var waiters: [UUID: CheckedContinuation<Void, Never>] = [:]
  }

  private init() {
    monitor.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let isSatisfied = path.status == .satisfied
      let resumed: [CheckedContinuation<Void, Never>] = self.lock.withLock { state in
        state.satisfied = isSatisfied
        guard isSatisfied else { return [] }
        let pending = Array(state.waiters.values)
        state.waiters.removeAll()
        return pending
      }
      if !isSatisfied {
        BotroomLog.network.info("Network path unsatisfied; pausing retries")
      } else if !resumed.isEmpty {
        BotroomLog.network.info("Network path restored; resuming \(resumed.count, privacy: .public) stream(s)")
      }
      for continuation in resumed {
        continuation.resume()
      }
    }
    monitor.start(queue: queue)
  }

  public var isConnected: Bool {
    lock.withLock { $0.satisfied }
  }

  public func waitUntilConnected() async {
    if isConnected { return }
    let id = UUID()
    await withTaskCancellationHandler {
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        let shouldResumeImmediately: Bool = lock.withLock { state in
          if state.satisfied { return true }
          state.waiters[id] = continuation
          return false
        }
        if shouldResumeImmediately {
          continuation.resume()
        }
      }
    } onCancel: {
      let cancelled = self.lock.withLock { state in
        state.waiters.removeValue(forKey: id)
      }
      cancelled?.resume()
    }
  }
}
