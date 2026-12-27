import BotroomCore
import BotroomDesign
import SwiftUI

enum ComputerControl: String, CaseIterable, Sendable {
  case type, press, shell

  var label: String {
    switch self {
    case .type: "Type"
    case .press: "Keys"
    case .shell: "Shell"
    }
  }
  var symbol: String {
    switch self {
    case .type: "textformat"
    case .press: "keyboard"
    case .shell: "terminal"
    }
  }
  var title: String {
    switch self {
    case .type: "Type text"
    case .press: "Press keys"
    case .shell: "Run a command"
    }
  }
  var field: String {
    switch self {
    case .type: "Text"
    case .press: "Keys"
    case .shell: "Command"
    }
  }
  var hint: String {
    switch self {
    case .type: "Typed where the cursor is on this computer. Your input is not sent to the model."
    case .press: "Separated by commas, for example ctrl,l or enter."
    case .shell: "Runs in the isolated cloud computer for at most 30 seconds, with no access to your computers or vault. It starts in an empty folder; the bot’s files are in /home/botroom."
    }
  }
  func act(_ text: String) -> ComputerAct {
    switch self {
    case .type: .type(text)
    case .press: .press(ComputerAct.keys(text))
    case .shell: .shell(text)
    }
  }
}

struct ComputerSheetView: View {
  let sheet: ComputerSheet
  let name: String
  let store: BotComputerStore
  let address: BotroomAddress
  @State private var cleanStart = false

  var body: some View {
    switch sheet {
    case .run: RunJobSheet(store: store, address: address)
    case .clean: CleanSessionSheet(store: store)
    case .details: ComputerDetailsSheet(name: name, store: store)
    case .control(let control, let job): ControlSheet(control: control, job: job, store: store)
    case .live(let bot): LiveScreenView(bot: bot, name: name, store: store, address: address)
    case .cancel(let job):
      ConfirmSheet(title: "Cancel this job?", message: "The computer stops this task. Anything it already did outside Botroom may still need a look.", confirm: "Cancel job", retry: Copy.tryAgain) {
        await store.cancel(job)
      }
    case .takeOver(let job):
      ConfirmSheet(title: "Take control from \(name)?",
                   message: "\(name) waits where it is. Botroom stops anything it left running in the computer and reloads the open page. Then the screen is yours until you hand it back.",
                   confirm: "Take control", destructive: false) { await store.takeOver(job) }
    case .release(let job):
      ConfirmSheet(title: "Release and pause?", message: "The computer pauses with its files kept. Nothing runs on it until it’s started again.", confirm: "Release & pause", destructive: false) {
        await store.release(job, asCleanStart: cleanStart)
      } extra: {
        Toggle(isOn: $cleanStart) {
          Text("Save it as the clean starting point for new computers. I confirm it’s idle, holds no sensitive data, passwords or signed-in accounts, and is safe to copy.")
            .font(Typography.meta).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityIdentifier("computer.cleanStart")
      }
    }
  }
}

private struct ControlSheet: View {
  let control: ComputerControl
  let job: CloudJob
  let store: BotComputerStore
  @State private var text = ""
  @State private var output: String?
  @State private var sending = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    ProfileFormSheet(title: control.title, description: control.hint, confirm: control == .shell ? "Run" : "Send", busy: sending ? "Sending…" : nil,
               ready: !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, problem: problem, cancel: output == nil ? Copy.cancel : Copy.done,
               identifier: "control.send", height: 420, run: send) {
      ProfileField(label: control.field) {
        TextField(control.field, text: $text, prompt: Text(""), axis: control == .shell ? .vertical : .horizontal)
          .lineLimit(control == .shell ? 3...6 : 1...1)
          .panelInput(control == .shell ? Typography.mono : Typography.body)
          .autocorrectionDisabled()
          #if os(iOS)
          .textInputAutocapitalization(.never)
          #endif
          .accessibilityIdentifier("control.text")
      }
      if let output { OutputBox(text: output) }
    }
  }

  private func send() {
    sending = true
    problem = nil
    Task {
      let (outcome, shown) = await store.act(control.act(text), on: job)
      sending = false
      switch outcome {
      case .done:
        store.clearProblem()
        if control == .shell { output = shown } else { dismiss() }
      case .refused(let message): problem = message
      case .dropped: break
      }
    }
  }
}

private struct CleanSessionSheet: View {
  let store: BotComputerStore
  @State private var engine = JobForm.Kind.codex
  @State private var workspace = ""

  var body: some View {
    ConfirmSheet(title: "Start the next session clean?",
                 message: "This chat keeps its history, but the next Codex or Claude Code job in this workspace won’t remember earlier sessions there. Check the computer for unfinished work first.",
                 confirm: "Start clean") {
      await store.startClean(engine, workspaceId: workspace)
    } extra: {
      VStack(alignment: .leading, spacing: 12) {
        ProfileField(label: "Engine") {
          ProfilePicker(label: "Engine", options: [JobForm.Kind.codex, .claude].map { ($0, $0.label) }, selection: $engine, identifier: "clean.engine")
        }
        ProfileField(label: "Workspace ID") {
          TextField("Workspace ID", text: $workspace, prompt: Text("")).panelInput().autocorrectionDisabled()
            #if os(iOS)
            .textInputAutocapitalization(.never)
            #endif
            .onChange(of: workspace) { _, now in if now.utf16.count > JobForm.nameLimit { workspace = ReplyText.prefix(now, JobForm.nameLimit) } }
            .accessibilityIdentifier("clean.workspace")
        }
      }
    }
  }
}

private struct ComputerDetailsSheet: View {
  let name: String
  let store: BotComputerStore
  @State private var confirming = false
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          SheetTitle("Computer details")
          Text("\(name)’s saved files and website sign-ins.").font(Typography.meta).foregroundStyle(Palette.muted)
          Text("Saved files and sign-ins").font(Typography.name).accessibilityAddTraits(.isHeader)
          Text("\(name) keeps its files and website sign-ins between tasks.").font(Typography.meta).foregroundStyle(Palette.muted)
          Text("Clearing stops its computer and removes those files and sign-ins. Your chats and saved Library copies stay.").font(Typography.meta)
          if let receipt = store.receipt { Text(receipt.message).font(Typography.meta).accessibilityIdentifier("clear.receipt") }
          if let problem = store.problem, !confirming { ProfileProblemText(problem) }
          Button(store.work == .clearing ? "Checking…" : store.clearUnfinished ? "Check clearing" : "Clear files and sign-ins") {
            if store.clearUnfinished { Task { await store.clearFilesAndSignIns() } } else { store.beginClear(); confirming = true }
          }
          .buttonStyle(GroupButtonStyle())
          .disabled(store.work != nil)
          .accessibilityIdentifier("computer.clear")
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .background(Palette.background)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("details.done") } }
    }
    #if os(macOS)
    .frame(width: 460, height: 380)
    #endif
    .onAppear { store.clearProblem() }
    .sheet(isPresented: $confirming) {
      ConfirmSheet(title: "Clear files and sign-ins?",
                   message: "This stops \(name)’s computer, removes its files and signs it out of websites. The files cannot be restored. Your chats and saved Library copies stay.",
                   confirm: "Clear files and sign-ins", retry: store.clearUnfinished ? "Check clearing" : Copy.tryAgain) { await store.clearFilesAndSignIns() }
    }
  }
}
