import Testing
@testable import BotroomCore

@Suite struct DictationMachineTests {
  typealias Machine = DictationMachine

  private static func machine(_ phase: Machine.Phase) -> Machine {
    var machine = Machine()
    func go(_ events: Machine.Event...) { for event in events { _ = machine.apply(event) } }
    switch phase {
    case .idle: break
    case .starting: go(.tap(botId: "a"))
    case .asking: go(.tap(botId: "a"), .ask(run: 1))
    case .recording: go(.tap(botId: "a"), .ready(run: 1), .started(run: 1))
    case .keeping: go(.tap(botId: "a"), .ready(run: 1), .started(run: 1), .interrupted)
    case .transcribing: go(.tap(botId: "a"), .ready(run: 1), .started(run: 1), .tap(botId: "a"))
    }
    #expect(machine.phase == phase)
    return machine
  }

  private struct Step {
    let event: Machine.Event
    let legal: [Machine.Phase: (Machine.Phase, [Machine.Effect])]
  }

  private static let observations: [Step] = [
    Step(event: .ready(run: 1), legal: [.starting: (.starting, [.startRecorder])]),
    Step(event: .ask(run: 1), legal: [.starting: (.asking, [])]),
    Step(event: .blocked(run: 1), legal: [.starting: (.idle, [.problem])]),
    Step(event: .started(run: 1), legal: [.starting: (.recording, [])]),
    Step(event: .startFailed(run: 1), legal: [.starting: (.idle, [.showError])]),
    Step(event: .limit(run: 1), legal: [.recording: (.transcribing, [.stopRecorder])]),
    Step(event: .broken(run: 1), legal: [.recording: (.idle, [.cancelRecorder, .showError])]),
    Step(event: .clip(run: 1, milliseconds: 599), legal: [.transcribing: (.idle, [.tooShort]), .keeping: (.idle, [.tooShort])]),
    Step(event: .clip(run: 1, milliseconds: 600), legal: [.transcribing: (.transcribing, [.transcribe]), .keeping: (.idle, [.keepUnsent])]),
    Step(event: .clipFailed(run: 1), legal: [.transcribing: (.idle, [.showError]), .keeping: (.idle, [.showError])]),
    Step(event: .transcribed(run: 1, empty: false), legal: [.transcribing: (.idle, [.insert])]),
    Step(event: .transcribed(run: 1, empty: true), legal: [.transcribing: (.idle, [.noSpeech])]),
    Step(event: .transcriptionFailed(run: 1, keep: true), legal: [.transcribing: (.idle, [.keep, .showError])]),
    Step(event: .transcriptionFailed(run: 1, keep: false), legal: [.transcribing: (.idle, [.showError])]),
  ]

  private static let intents: [Step] = [
    Step(event: .tap(botId: "b"), legal: [.idle: (.starting, [.begin, .loadSettings]), .recording: (.transcribing, [.stopRecorder])]),
    Step(event: .retry(botId: "b"), legal: [.idle: (.transcribing, [.begin, .transcribe])]),
    Step(event: .continued, legal: [.asking: (.starting, [.startRecorder])]),
    Step(event: .interrupted, legal: [.starting: (.idle, [.cancelRecorder]), .asking: (.idle, [.cancelRecorder]), .recording: (.keeping, [.stopRecorder])]),
    Step(event: .cancel, legal: Dictionary(uniqueKeysWithValues: Machine.Phase.allCases.map { ($0, (.idle, [.abortTranscription, .cancelRecorder])) })),
  ]

  @Test(arguments: Machine.Phase.allCases)
  func everyEventIsAppliedWhereItBelongsAndChangesNothingElsewhere(phase: Machine.Phase) {
    for (steps, refusal) in [(Self.observations, Machine.Outcome.ignored(.inactive)), (Self.intents, nil)] {
      for step in steps {
        var machine = Self.machine(phase)
        if phase == .idle { _ = machine.apply(.tap(botId: "a")); _ = machine.apply(.blocked(run: 1)) }
        let before = machine
        let outcome = machine.apply(step.event)
        if let (next, effects) = step.legal[phase] {
          #expect(outcome == .applied(effects) && machine.phase == next, "\(step.event) in \(phase)")
        } else {
          #expect(machine == before, "\(step.event) in \(phase)")
          if let refusal { #expect(outcome == refusal) } else if case .applied = outcome { Issue.record("\(step.event) in \(phase)") }
        }
      }
    }
  }

  @Test(arguments: Machine.Phase.allCases.filter { $0 != .idle })
  func aLateObservationAfterCancelIsStaleEverywhere(phase: Machine.Phase) {
    var machine = Self.machine(phase)
    _ = machine.apply(.cancel)
    let ended = machine
    for step in Self.observations {
      #expect(machine.apply(step.event) == .ignored(.stale), "\(step.event) after \(phase)")
      #expect(machine == ended)
    }
  }

  @Test func theWordsBelongToTheBotTheRecordingBeganIn() {
    var machine = Self.machine(.recording)
    _ = machine.apply(.tap(botId: "another"))
    #expect(machine.botId == "a" && machine.phase == .transcribing)
  }
}
