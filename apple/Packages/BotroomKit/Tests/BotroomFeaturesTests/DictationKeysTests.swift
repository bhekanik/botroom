#if os(macOS)
import AppKit
import Foundation
import Testing
@testable import BotroomCore
@testable import BotroomFeatures

@MainActor @Suite struct DictationKeysTests {
  private final class Recorder: DictationRecording {
    var permission: MicrophonePermission { .granted }
    var stops = 0, cancels = 0
    func start(maxSeconds: Double, onLevel: @escaping @MainActor (Double) -> Void,
               onEnd: @escaping @MainActor (DictationRecorderEnd) -> Void) async throws(DictationRecorderFailure) {}
    func stop() async throws(DictationRecorderFailure) -> DictationClip {
      stops += 1
      return DictationClip(data: Data(count: 2000), milliseconds: 1000)
    }
    func cancel() { cancels += 1 }
  }

  private struct Silent: HTTPClient {
    func send(_ request: URLRequest) async throws(TransportFailure) -> HTTPResult { throw .offline }
  }

  private let recorder = Recorder()

  private func watcher() throws -> (DictationKeyWatcher, DictationStore) {
    let recorder = recorder
    let store = DictationStore(address: try BotroomAddress.parse("keys.example.com"), cookie: "fixture", http: Silent(), isCurrent: { true }, onSignedOut: {},
                               settings: { nil }, makeRecorder: { recorder })
    let watcher = DictationKeyWatcher()
    watcher.store = store
    watcher.draft = DictationDraft(botId: "pa", chatId: { nil }, context: { "context" }, insert: { _ in })
    return (watcher, store)
  }

  private func key(_ type: NSEvent.EventType, _ characters: String, _ code: UInt16, _ modifiers: NSEvent.ModifierFlags = .command, again: Bool = false) -> NSEvent {
    NSEvent.keyEvent(with: type, location: .zero, modifierFlags: modifiers, timestamp: 0, windowNumber: 0, context: nil, characters: characters,
                     charactersIgnoringModifiers: characters, isARepeat: again, keyCode: code)!
  }

  private func settle(_ store: DictationStore, _ phase: DictationMachine.Phase) async {
    let deadline = ContinuousClock.now + .seconds(10)
    while store.phase != phase, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(2)) }
    #expect(store.phase == phase)
  }

  @Test(arguments: [true, false]) func commandDHeldEndsWhenEitherKeyIsLetGo(letterFirst: Bool) async throws {
    let (watcher, store) = try watcher()
    #expect(watcher.handle(key(.keyDown, "d", 2)))
    await settle(store, .recording)
    #expect(watcher.handle(key(.keyDown, "d", 2, again: true)) && store.phase == .recording)
    try await Task.sleep(for: .milliseconds(350))
    if letterFirst { #expect(watcher.handle(key(.keyUp, "d", 2))) }
    else { #expect(!watcher.handle(key(.flagsChanged, "", 55, []))) }
    await settle(store, .idle)
    #expect(recorder.stops == 1 && store.keepsRecording(for: "pa"))
  }

  @Test func aQuickCommandDIsHandsFreeAndEscapeCancels() async throws {
    let (watcher, store) = try watcher()
    #expect(!watcher.handle(key(.keyDown, "\u{1b}", 53, [])))
    _ = watcher.handle(key(.keyDown, "d", 2))
    _ = watcher.handle(key(.keyUp, "d", 2))
    await settle(store, .recording)
    #expect(watcher.handle(key(.keyDown, "\u{1b}", 53, [])))
    #expect(store.phase == .idle && recorder.cancels == 1 && recorder.stops == 0)
  }

  @Test func otherKeysAndACoveredComposerAreLeftAlone() throws {
    let (watcher, store) = try watcher()
    #expect(!watcher.handle(key(.keyDown, "d", 2, [])) && !watcher.handle(key(.keyDown, "d", 2, [.command, .shift])) && !watcher.handle(key(.keyDown, "c", 8)))
    watcher.enabled = false
    #expect(!watcher.handle(key(.keyDown, "d", 2)))
    #expect(store.phase == .idle)
  }
}
#endif
