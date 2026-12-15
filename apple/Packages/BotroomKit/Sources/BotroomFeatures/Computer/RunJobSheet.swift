import BotroomCore
import BotroomDesign
import SwiftUI

struct RunJobSheet: View {
  let store: BotComputerStore
  let address: BotroomAddress
  @State private var form = JobForm()
  @State private var requestId = UUID().uuidString.lowercased()
  @State private var sent: JobForm?
  @State private var starting = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  private var computers: [PairedComputer] { store.value?.computers ?? [] }

  var body: some View {
    ProfileFormSheet(title: "Run on a computer", description: "Uses the computer’s own tools and sign-ins. Anything not already approved is denied.", confirm: "Start job",
               busy: starting ? "Starting…" : nil, ready: !computers.isEmpty && form.complete, problem: problem ?? (store.value == nil ? store.readError : nil),
               identifier: "run.start", height: 600, run: start) {
      VStack(alignment: .leading, spacing: 16) {
        if store.value != nil, computers.isEmpty {
          VStack(alignment: .leading, spacing: 4) {
            Text("No computer is paired yet, so a job has nowhere to run.").font(Typography.meta).foregroundStyle(Palette.muted)
              .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("run.unpaired")
            WebLink(words: "Add a computer", url: address.url("/?settings=computers"), leavesApp: false)
          }
          .padding(12)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
        }
        ProfileField(label: "Job") {
          ProfilePicker(label: "Job", options: JobForm.Kind.allCases.map { ($0, $0.label) }, selection: $form.kind, identifier: "run.kind")
        }
        ProfileField(label: "Workspace ID", hint: "The folder name configured on the computer.") { name("Workspace ID", $form.workspaceId, "run.workspace") }
        ProfileField(label: "Computer") {
          ProfilePicker(label: "Computer", options: [(nil, "Automatic: eligible computers first")] + computers.map { (Optional($0.id), $0.label) }, selection: $form.workerId,
                      identifier: "run.computer")
        }
        if form.kind == .command {
          ProfileField(label: "Command name") { name("Command name", $form.command, "run.command") }
          ProfileField(label: "Arguments", hint: "A JSON array.") {
            MessageTextEditor(text: $form.arguments, label: "Arguments", identifier: "run.arguments", font: Typography.mono).frame(height: 88)
          }
        } else {
          ProfileField(label: "Task") {
            MessageTextEditor(text: $form.prompt, label: "Task", identifier: "run.prompt", font: Typography.body).frame(height: 140)
          }
        }
      }
    }
    .task { await store.refresh() }
    .onChange(of: form) { _, now in
      var fitted = now
      fitted.workspaceId = ReplyText.prefix(now.workspaceId, JobForm.nameLimit)
      fitted.command = ReplyText.prefix(now.command, JobForm.nameLimit)
      fitted.prompt = ReplyText.prefix(now.prompt, JobForm.promptLimit)
      if fitted != now { form = fitted }
    }
  }

  private func name(_ label: String, _ text: Binding<String>, _ identifier: String) -> some View {
    TextField(label, text: text, prompt: Text("")).panelInput().autocorrectionDisabled()
      #if os(iOS)
      .textInputAutocapitalization(.never)
      #endif
      .accessibilityIdentifier(identifier)
  }

  private func start() {
    if let sent, sent != form { requestId = UUID().uuidString.lowercased() }
    sent = form
    starting = true
    problem = nil
    Task {
      let outcome = await store.submit(form, requestId: requestId)
      starting = false
      switch outcome {
      case .done: store.clearProblem(); dismiss()
      case .refused(let message): problem = message; store.clearProblem()
      case .dropped: break
      }
    }
  }
}

enum ComposerFlow: String, Identifiable {
  case run, schedule, meeting
  var id: String { rawValue }
}

struct ComposerFlows: ViewModifier {
  let bot: RosterBot
  let room: RoomStore?
  @Binding var flow: ComposerFlow?

  func body(content: Content) -> some View {
    content
      .sheet(item: $flow) { flow in
        if let room {
          switch flow {
          case .run: RunJobSheet(store: room.botProfiles.computer(forBot: bot.id), address: room.profile.address)
          case .schedule:
            ScheduleSheet(name: bot.name, store: room.botProfiles.work(forBot: bot.id), schedule: nil,
                          zone: room.botProfiles.work(forBot: bot.id).value?.workspaceZone ?? room.timeZone?.identifier)
          case .meeting:
            MeetingCaptureSheet(botId: bot.id, botName: bot.name, room: room, recorder: MeetingRecorder.installed ?? MeetingRecorder())
          }
        }
      }
      .onChange(of: bot.id) { flow = nil }
  }
}

struct ComposerFlowItems: View {
  let choose: (ComposerFlow) -> Void

  var body: some View {
    Section {
      Button("Run on a computer…", systemImage: "desktopcomputer") { choose(.run) }.accessibilityIdentifier("composer.run")
      Button("Schedule a task…", systemImage: "calendar.badge.clock") { choose(.schedule) }.accessibilityIdentifier("composer.schedule")
      Button("Capture meeting…", systemImage: "waveform") { choose(.meeting) }.accessibilityIdentifier("composer.meeting")
    }
  }
}
