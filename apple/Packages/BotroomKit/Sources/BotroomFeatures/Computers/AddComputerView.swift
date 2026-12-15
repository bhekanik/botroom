import BotroomCore
import BotroomDesign
import SwiftUI

struct AddComputerView: View {
  let room: RoomStore
  @State private var plan = ComputerPlan()
  @State private var enrollment: ComputerEnrollment?
  @State private var widening = false
  @State private var showsExact = false
  @State private var now = Date.now
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase

  private var bots: [String] { room.bots.map(\.id) }
  private var store: ComputersStore { room.services.computers }

  var body: some View {
    Form {
      Section { Text("Step \(plan.place)").font(.footnote).foregroundStyle(Palette.muted).accessibilityIdentifier("settings.computer.step") }
      switch plan.step {
      case .purpose: purpose
      case .things: things
      case .bots: chooseBots
      case .command:
        if let enrollment { ConnectComputerSections(room: room, plan: plan, enrollment: enrollment, details: plan.details(bots), now: now, back: back) { dismiss() } }
      }
      if plan.step != .command { buttons }
    }
    .formStyle(.grouped)
    .navigationTitle("Add a computer")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    .scrollDismissesKeyboard(.interactively)
    #endif
    .onDisappear { [enrollment] in enrollment?.discard() }
    .task(id: Following(enrollment: enrollment.map(ObjectIdentifier.init), active: scenePhase != .background)) { await follow() }
    .alert(ComputerAccessLevel.confirmTitle("this computer"), isPresented: $widening) {
      Button("Keep current access", role: .cancel) {}
      Button("Give full access") { plan.access = .full }
    } message: { Text(ComputerAccessLevel.confirmMessage) }
  }

  @ViewBuilder private var purpose: some View {
    Section {
      Toggle(isOn: $plan.myThings) {
        ServiceWords(title: "Let bots work on my things here", help: "Folders you choose, the tools you’ve installed, and your Claude Code or Codex. You approve what they do.")
      }
      .accessibilityIdentifier("settings.computer.myThings")
      Toggle(isOn: $plan.hostComputers) {
        ServiceWords(title: "Give bots their own computers here", help: "Each bot gets a sealed computer with its own browser. It can’t see your files. Best on a machine that’s usually on and idle.")
      }
      .accessibilityIdentifier("settings.computer.host")
    } header: {
      Text("What should this computer do? Choose one or both")
    } footer: {
      if plan.hostComputers { ModelsFootnote(lines: [.init(text: "Bot computers run here only when this Botroom is set to use your computers for them, with a usage budget.")]) }
    }
    if plan.myThings {
      Section {
        Picker("Run any command here", selection: Binding(get: { plan.access }, set: { if $0 == .full { widening = true } else { plan.access = $0 } })) {
          ForEach(ComputerAccessLevel.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.menu)
        .accessibilityIdentifier("settings.computer.access")
      } footer: {
        ModelsFootnote(lines: [.init(text: plan.access.help + (plan.access == .off ? "" : " The computer’s own setup must also turn it on."))])
      }
    }
  }

  @ViewBuilder private var things: some View {
    Section {
      ServiceTextField(label: "Folders", text: $plan.folders, placeholder: "projects, notes", hint: "Names for folders you set up on that computer, like “projects”.", limit: 2000, id: "folders")
      ForEach(ComputerPlan.Agent.allCases) { agent in
        Toggle(isOn: Binding(get: { plan.agents.contains(agent) }, set: { if $0 { plan.agents.insert(agent) } else { plan.agents.remove(agent) } })) {
          ServiceWords(title: agent.label, help: "If it’s installed and signed in there.")
        }
        .accessibilityIdentifier("settings.computer.\(agent.rawValue)")
        ServiceLinkRow(label: agent.install.label, url: agent.install.url).font(.footnote)
      }
      Toggle(isOn: $plan.askFirst) { ServiceWords(title: "Ask me before agent actions", help: "Codex and Claude Code check with you before they change things") }
        .disabled(plan.agents.isEmpty)
      ServiceTextField(label: "Other tools", text: $plan.tools, placeholder: "git, gh, curl", hint: "Command names from that computer’s setup", limit: 2000, id: "tools")
      ServiceProblem(message: plan.invalidWords)
    } header: {
      Text("What bots may use there")
    } footer: {
      ModelsFootnote(lines: [.init(text: "That computer only offers what its own setup allows. These names must match it, so nothing extra is granted.")])
    }
    Section {
      DisclosureGroup("Details", isExpanded: $showsExact) {
        Text("Exact capability allow-list, comma separated").font(.footnote).foregroundStyle(Palette.muted)
        MessageTextEditor(text: Binding(get: { plan.custom ?? plan.generated.joined(separator: ", ") }, set: { plan.custom = $0 }), label: "Exact capability allow-list",
                          identifier: "settings.computer.exact", font: Typography.mono).frame(height: 88)
        if plan.custom != nil { Button("Use the choices above") { plan.custom = nil }.foregroundStyle(Palette.primary) }
      }
    }
  }

  private var chooseBots: some View {
    Section {
      Toggle(isOn: $plan.allBots) { ServiceWords(title: "All bots", help: "Including bots you make later") }.accessibilityIdentifier("settings.computer.allBots")
      if !plan.allBots {
        ForEach(room.bots) { bot in
          Toggle(isOn: Binding(get: { plan.chosen.contains(bot.id) }, set: { if $0 { plan.chosen.insert(bot.id) } else { plan.chosen.remove(bot.id) } })) {
            HStack(spacing: 10) { RosterFace(bot: bot, size: 24); Text(bot.name) }
          }
          .accessibilityIdentifier("settings.computer.bot.\(bot.id)")
        }
      }
    } header: {
      Text("Which bots can use it")
    }
  }

  private var buttons: some View {
    Section {
      if let hint = plan.hint(bots) { Text(hint).font(.footnote).foregroundStyle(Palette.muted) }
      ServiceActions {
        Button(plan.step == .bots || plan.steps.count == 2 ? "Get the command" : "Continue", action: next).disabled(!plan.canContinue(bots)).accessibilityIdentifier("settings.computer.next")
        if plan.step != .purpose { Button("Back", action: back).accessibilityIdentifier("settings.computer.back") }
      }
    }
  }

  private func next() {
    plan.next()
    guard plan.step == .command else { return }
    let made = store.enrollment(plan, bots: bots)
    enrollment = made
    Task { await made.make() }
  }

  private struct Following: Equatable { let enrollment: ObjectIdentifier?; let active: Bool }

  private func follow() async {
    guard let enrollment, scenePhase != .background else { return }
    var tick = 0
    while !Task.isCancelled {
      now = .now
      let machine = enrollment.workerId.flatMap { store.value?.machine($0) }
      if tick.isMultiple(of: 2), enrollment.isPolling || (enrollment.workerId != nil && machine?.online != true) {
        await enrollment.poll()
        if enrollment.workerId != nil { await store.page.refresh() }
      }
      tick += 1
      try? await Task.sleep(for: .seconds(1))
    }
  }

  private func back() {
    enrollment?.discard()
    enrollment = nil
    plan.back()
  }
}

struct ConnectComputerSections: View {
  let room: RoomStore
  let plan: ComputerPlan
  let enrollment: ComputerEnrollment
  let details: String
  let now: Date
  let back: () -> Void
  let done: () -> Void
  @State private var showsDetails = false
  @State private var explains = false
  @State private var copied = false

  private var store: ComputersStore { room.services.computers }
  private var machine: PairedMachine? { enrollment.workerId.flatMap { store.value?.machine($0) } }

  var body: some View {
    Group {
      if let machine, enrollment.isReady(machine) {
        ReadyComputerSections(store: store, machine: machine, problems: enrollment.steps(online: true).filter { $0.state == .failed }, done: done)
      } else {
        command(now)
        if enrollment.installerStarted {
          Section("Setting up") { ForEach(enrollment.steps(online: machine?.online == true)) { SetupStepRow(step: $0) } }
        }
        explanation
        Section { DisclosedText(summary: "Details", text: enrollment.notice.map { "\(details)\n\n\($0)" } ?? details, open: $showsDetails) }
        Section {
          ServiceActions {
            Button("Get a new code") { copied = false; Task { await enrollment.make() } }.disabled(enrollment.making).accessibilityIdentifier("settings.computer.newCode")
            Button("Back", action: back).disabled(enrollment.making).accessibilityIdentifier("settings.computer.back")
          }
        }
      }
    }
  }

  private func command(_ now: Date) -> some View {
    Section {
      if let words = enrollment.command, !enrollment.isExpired(now) {
        Text(words).font(.footnote.monospaced()).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
          .privacySensitive()
          .accessibilityLabel("Command to run")
          .accessibilityValue(words)
          .accessibilityIdentifier("settings.computer.command")
        ServiceActions {
          Button(copied ? "Copied" : "Copy command") { if MessagePasteboard.copy(words) { copied = true } }.accessibilityIdentifier("settings.computer.copy")
        }
      } else if enrollment.making {
        Text("Making a one-use code…").font(.footnote).foregroundStyle(Palette.muted)
      }
      if let words = enrollment.waitingWords(now) {
        HStack(spacing: 8) { ServiceDot(tone: .attention); Text(words).font(.footnote).monospacedDigit().foregroundStyle(Palette.muted) }
      }
      if enrollment.isExpired(now) { Text("This code expired. Get a new one.") }
      ServiceProblem(message: enrollment.problem)
      if enrollment.problem == ComputerEnrollment.refused { WebLink(words: "Add it on the web", url: room.profile.address.url("/?settings=computers&from=app")) }
    } header: {
      Text("Run this on the computer you’re adding")
    }
  }

  private var explanation: some View {
    Section {
      DisclosureGroup("What does this do?", isExpanded: $explains) {
        ForEach(lines, id: \.self) { Text($0).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
        ServiceLinkRow(label: "Get Node.js", url: URL(string: "https://nodejs.org/en/download")!).font(.footnote)
        if let script = enrollment.script {
          ServiceLinkRow(label: "Read the script", url: script).font(.footnote)
          Text("Read it before you run it. It comes from your own Botroom and checks the helper’s SHA-256.").font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
    }
  }

  private var lines: [String] {
    [
      "Installs the Botroom helper for your user only, in a folder named .botroom. It needs Node.js 24 or later.",
      "Asks the computer’s name and where its folders are, in that terminal. Nothing is shared until a bot you allowed asks, and you can revoke it any time.",
      "Connects this computer to \(enrollment.serverHost) with a code that works once. It then keeps its own private credential.",
      "Runs the helper in the background, and after restarts. Your password is never typed into Botroom.",
    ] + (plan.hostComputers ? ["Bot computers need one more step on the host, which asks for your password in its own terminal. See Bot computer hosts in the docs."] : [])
  }
}

struct SetupStepRow: View {
  let step: ComputerSetupStep

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      mark.frame(width: 18)
      VStack(alignment: .leading, spacing: 4) {
        Text(step.label).foregroundStyle(step.state == .pending ? Palette.muted : Palette.foreground)
        SetupStepNote(step: step)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("settings.computer.step.\(step.id)")
  }

  @ViewBuilder private var mark: some View {
    switch step.state {
    case .done: Image(systemName: "checkmark").accessibilityLabel("Done")
    case .failed: Image(systemName: "xmark").foregroundStyle(Palette.destructive).accessibilityLabel("Failed")
    case .running: ServiceDot(tone: .attention).accessibilityHidden(false).accessibilityLabel("Running")
    case .pending: ServiceDot(tone: .off)
    }
  }
}

struct SetupStepNote: View {
  let step: ComputerSetupStep
  @State private var copied = false

  var body: some View {
    if let detail = step.detail { Text(detail).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    if let fix = step.fix {
      Text(fix).font(.footnote.monospaced()).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
      if let command = step.fixCommand {
        ServiceActions { Button(copied ? "Copied" : "Copy fix") { if MessagePasteboard.copy(command) { copied = true } } }
      }
    }
  }
}

struct ReadyComputerSections: View {
  let store: ComputersStore
  let machine: PairedMachine
  let problems: [ComputerSetupStep]
  let done: () -> Void
  @State private var proof: BoundaryProof?
  @State private var checking = false
  @State private var problem: String?

  var body: some View {
    Section("Connected") {
      ServiceRow(title: "\(machine.title) is ready", tone: .online, status: machine.connectedLine).accessibilityIdentifier("settings.computer.ready")
    }
    if !problems.isEmpty {
      Section("Needs attention") {
        ForEach(problems) { step in
          VStack(alignment: .leading, spacing: 4) { Text(step.label); SetupStepNote(step: step) }
        }
      }
    }
    if machine.access == .off {
      Section { Text(ComputerAccessLevel.off.help).font(.footnote).foregroundStyle(Palette.muted) }
    } else {
      Section("Try it") {
        ServiceWords(title: "Check its boundary", help: "Botroom runs one command on \(machine.title) that tries a direct connection, then tells you what happened.")
        ServiceActions {
          Button(checking ? "Checking" : proof == nil ? "Try it" : "Check again", action: check).disabled(checking).accessibilityIdentifier("settings.computer.try")
        }
        if let proof {
          ServiceWords(title: proof.verified, help: proof.lines.joined(separator: "\n")).accessibilityIdentifier("settings.computer.proof")
        }
        ServiceProblem(message: problem)
      }
    }
    Section {
      ServiceActions { Button("Done", action: done).accessibilityIdentifier("settings.computer.done") }
    } footer: {
      ModelsFootnote(lines: [.init(text: "Your bots can use it from their next task. Manage it in Your computers.")])
    }
  }

  private func check() {
    checking = true
    problem = nil
    Task {
      switch await store.checkBoundary(machine) {
      case .value(let result): proof = result
      case .failed(let message): problem = message
      case .dropped: break
      }
      checking = false
    }
  }
}
