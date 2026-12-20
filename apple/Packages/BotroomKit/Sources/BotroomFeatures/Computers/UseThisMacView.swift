#if os(macOS)
import BotroomCore
import BotroomDesign
import SwiftUI
import UniformTypeIdentifiers

struct UseThisMacView: View {
  let room: RoomStore
  @State private var computerName = ComputerEnrollment.defaultMacName()
  @State private var plan = ComputerPlan()
  @State private var chosenFolders: [PickedFolder] = []
  @State private var pickingFolder = false
  @State private var enrollment: ComputerEnrollment?
  @State private var widening = false
  @State private var showingCommand = false
  @State private var copied = false
  @State private var now = Date.now
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase

  private struct PickedFolder: Equatable, Identifiable {
    let id: String
    let path: String
  }

  private struct Following: Equatable {
    let enrollment: ObjectIdentifier?
    let active: Bool
  }

  private var bots: [String] { room.bots.map(\.id) }
  private var store: ComputersStore { room.services.computers }
  private var machine: PairedMachine? { enrollment?.workerId.flatMap { store.value?.machine($0) } }
  private var trimmedName: String { computerName.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var folderMap: [String: String] {
    Dictionary(uniqueKeysWithValues: chosenFolders.map { ($0.id, $0.path) })
  }

  private var canStart: Bool {
    !trimmedName.isEmpty && trimmedName.count <= 80 && (plan.myThings || plan.hostComputers) &&
      (!plan.myThings || plan.allBots || !plan.botIds(bots).isEmpty)
  }

  var body: some View {
    Form {
      if let enrollment, let machine, enrollment.isReady(machine) {
        ReadyComputerSections(
          store: store,
          machine: machine,
          problems: enrollment.steps(online: true).filter { $0.state == .failed },
          done: { dismiss() }
        )
      } else if let enrollment {
        connecting(enrollment)
      } else {
        setupForm
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Use this Mac")
    .onDisappear { [enrollment] in enrollment?.discard() }
    .task(id: Following(enrollment: enrollment.map(ObjectIdentifier.init), active: scenePhase != .background)) {
      await follow()
    }
    .fileImporter(isPresented: $pickingFolder, allowedContentTypes: [.folder], allowsMultipleSelection: false) { result in
      guard case .success(let urls) = result, let url = urls.first else { return }
      addFolder(url)
    }
    .alert(ComputerAccessLevel.confirmTitle(trimmedName.isEmpty ? "this Mac" : trimmedName), isPresented: $widening) {
      Button("Keep current access", role: .cancel) {}
      Button("Give full access") { plan.access = .full }
    } message: {
      Text(ComputerAccessLevel.confirmMessage)
    }
  }

  @ViewBuilder private var setupForm: some View {
    Section("This Mac") {
      ServiceTextField(
        label: "Computer name",
        text: $computerName,
        placeholder: "My Mac",
        hint: "Shown in Settings and when bots ask to run something here.",
        limit: 80,
        id: "useThisMac.name"
      )
      Toggle(isOn: $plan.myThings) {
        ServiceWords(
          title: "Let bots work on my things here",
          help: "Folders you pick, installed tools, and your Claude Code or Codex."
        )
      }
      .accessibilityIdentifier("settings.useThisMac.myThings")
      Toggle(isOn: $plan.hostComputers) {
        ServiceWords(
          title: "Give bots their own computers here",
          help: "Runs sealed bot computers inside Podman on this Mac."
        )
      }
      .accessibilityIdentifier("settings.useThisMac.host")
    }

    if plan.myThings {
      Section {
        Picker("Run any command here", selection: Binding(
          get: { plan.access },
          set: { if $0 == .full { widening = true } else { plan.access = $0 } }
        )) {
          ForEach(ComputerAccessLevel.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.menu)
        .accessibilityIdentifier("settings.useThisMac.access")
      } header: {
        Text("Access")
      } footer: {
        ModelsFootnote(lines: [.init(text: plan.access.help)])
      }

      Section {
        ForEach(chosenFolders) { folder in
          HStack {
            VStack(alignment: .leading, spacing: 2) {
              Text(folder.id).font(.body.weight(.medium))
              Text(folder.path).font(.footnote.monospaced()).foregroundStyle(Palette.muted)
            }
            Spacer()
            Button("Remove", role: .destructive) {
              chosenFolders.removeAll { $0.id == folder.id }
              syncPlanFolders()
            }
          }
        }
        Button { pickingFolder = true } label: {
          Label("Choose a folder…", systemImage: "folder.badge.plus").foregroundStyle(Palette.primary)
        }
        .accessibilityIdentifier("settings.useThisMac.pickFolder")
      } header: {
        Text("Folders")
      } footer: {
        ModelsFootnote(lines: [.init(text: "Optional. Leave empty to give bots a scratch folder only.")])
      }

      Section("Coding agents") {
        ForEach(ComputerPlan.Agent.allCases) { agent in
          Toggle(isOn: Binding(
            get: { plan.agents.contains(agent) },
            set: { if $0 { plan.agents.insert(agent) } else { plan.agents.remove(agent) } }
          )) {
            ServiceWords(title: agent.label, help: "If installed and signed in on this Mac.")
          }
          .accessibilityIdentifier("settings.useThisMac.\(agent.rawValue)")
        }
      }

      Section("Which bots can use this Mac") {
        Toggle(isOn: $plan.allBots) {
          ServiceWords(title: "All bots", help: "Including bots you make later")
        }
        .accessibilityIdentifier("settings.useThisMac.allBots")
        if !plan.allBots {
          ForEach(room.bots) { bot in
            Toggle(isOn: Binding(
              get: { plan.chosen.contains(bot.id) },
              set: { if $0 { plan.chosen.insert(bot.id) } else { plan.chosen.remove(bot.id) } }
            )) {
              HStack(spacing: 10) { RosterFace(bot: bot, size: 24); Text(bot.name) }
            }
          }
        }
      }
    }

    Section {
      ServiceActions {
        Button("Connect this Mac", action: startConnection)
          .disabled(!canStart)
          .accessibilityIdentifier("settings.useThisMac.connect")
      }
    } footer: {
      ModelsFootnote(lines: [.init(text: "You’ll get a one-time command. Review it and run it in Terminal to install the helper and connect this Mac.")])
    }
  }

  @ViewBuilder private func connecting(_ enrollment: ComputerEnrollment) -> some View {
    Section("Connecting \(trimmedName)") {
      if enrollment.making {
        Text("Preparing setup for this Mac…").font(.footnote).foregroundStyle(Palette.muted)
      }
      if let words = enrollment.waitingWords(now) {
        HStack(spacing: 8) {
          ServiceDot(tone: .attention)
          Text(words).font(.footnote).monospacedDigit().foregroundStyle(Palette.muted)
        }
      }
      if enrollment.isExpired(now) {
        Text("This code expired. Start over to get a new one.")
          .font(.footnote)
          .foregroundStyle(Palette.muted)
      }
      ServiceProblem(message: enrollment.problem)
      if let cmd = enrollment.localInstallCommand(name: trimmedName, folders: folderMap),
         !enrollment.installerStarted, !enrollment.isExpired(now) {
        Text("Run this in Terminal on this Mac. It installs the helper from \(enrollment.serverHost) in ~/.botroom with the permissions you chose. Keep the code private.")
          .font(.footnote)
          .foregroundStyle(Palette.muted)
        DisclosedText(summary: "Review command", text: cmd, open: $showingCommand)
        ServiceActions {
          Button(copied ? "Copied" : "Copy command") {
            if MessagePasteboard.copy(cmd) { copied = true }
          }
          .accessibilityIdentifier("settings.useThisMac.copy")
        }
      }
    }

    if enrollment.installerStarted {
      Section("Setting up") {
        ForEach(enrollment.steps(online: machine?.online == true)) { SetupStepRow(step: $0) }
      }
    }

    Section {
      ServiceActions {
        Button("Start over") {
          enrollment.discard()
          self.enrollment = nil
          showingCommand = false
          copied = false
        }
        .accessibilityIdentifier("settings.useThisMac.reset")
      }
    }
  }

  private func addFolder(_ url: URL) {
    let raw = url.lastPathComponent
      .lowercased()
      .replacingOccurrences(of: "[^a-z0-9._-]+", with: "-", options: .regularExpression)
      .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    let base = raw.isEmpty ? "folder" : String(raw.prefix(40))
    var id = base
    var suffix = 2
    while chosenFolders.contains(where: { $0.id == id }) {
      id = "\(base)-\(suffix)"
      suffix += 1
    }
    chosenFolders.append(PickedFolder(id: id, path: url.path(percentEncoded: false)))
    syncPlanFolders()
  }

  private func syncPlanFolders() {
    plan.folders = chosenFolders.map(\.id).joined(separator: ", ")
  }

  private func startConnection() {
    syncPlanFolders()
    let made = store.enrollment(plan, bots: bots)
    enrollment = made
    showingCommand = false
    copied = false
    Task { await made.make() }
  }

  private func follow() async {
    guard let enrollment, scenePhase != .background else { return }
    var tick = 0
    while !Task.isCancelled {
      now = .now
      let current = enrollment.workerId.flatMap { store.value?.machine($0) }
      if tick.isMultiple(of: 2), enrollment.isPolling || (enrollment.workerId != nil && current?.online != true) {
        await enrollment.poll()
        if enrollment.workerId != nil { await store.page.refresh() }
      }
      tick += 1
      try? await Task.sleep(for: .seconds(1))
    }
  }
}
#endif
