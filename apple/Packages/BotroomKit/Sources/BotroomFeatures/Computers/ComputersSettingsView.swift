import BotroomCore
import BotroomDesign
import SwiftUI

struct ComputersSettingsView: View {
  let room: RoomStore
  @State private var revoking: PairedMachine?
  @State private var widening: PairedMachine?
  @State private var showsDetails = false
  #if os(macOS)
  @State private var copiedPath = false
  #endif
  @Environment(\.dynamicTypeSize) private var size

  private var store: ComputersStore { room.services.computers }
  private var page: ServicePage<PairedComputers> { store.page }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value {
        machines(value)
        ForEach(value.machines) { machine in details(machine, value) }
        botComputers(value)
        agents(value)
        if !value.machines.isEmpty { Section { DisclosedText(summary: "Details", text: value.details, open: $showsDetails) } }
      } else {
        Section("Your computers") { ServiceLoad(page: page, title: "Your computers", failed: "Couldn’t load your computers") }
      }
      #if os(macOS)
      if let bin = Bundle.main.resourceURL?.appendingPathComponent("bin"),
         FileManager.default.isExecutableFile(atPath: bin.appendingPathComponent("botroom").path) {
        Section("Terminal") {
          ServiceWords(title: "Botroom CLI", help: "With Node.js 24 or later, paste this command into Terminal to use the bundled CLI in that shell. This gives bots no access to your Mac.")
          Button(copiedPath ? "Copied" : "Copy terminal command") {
            let path = bin.path(percentEncoded: false).replacingOccurrences(of: "'", with: "'\\''")
            copiedPath = MessagePasteboard.copy("export PATH='\(path)':\"$PATH\" && botroom guide")
          }
          .accessibilityIdentifier("settings.computers.cli")
        }
      }
      #endif
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("Computers")
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if let notice = store.toolNotice {
        NoticeBar(words: notice.words, canUndo: idle, undo: { Task { await store.undoTool() } }) { store.dismiss(notice) }
          .task(id: notice) { AccessibilityNotification.Announcement(notice.words).post() }
      }
    }
    .task { await page.watch() }
    .onDisappear { [store, notice = store.toolNotice] in store.dismiss(notice) }
    .alert("Revoke \(revoking?.title ?? "this computer")?", isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }), presenting: revoking) { machine in
      Button("Keep it", role: .cancel) {}
      Button("Revoke access", role: .destructive) { Task { await store.revoke(machine) } }
    } message: { _ in Text(ComputersStore.revokeMessage) }
    .alert(ComputerAccessLevel.confirmTitle(widening?.title ?? "this computer"), isPresented: Binding(get: { widening != nil }, set: { if !$0 { widening = nil } }), presenting: widening) { machine in
      Button("Keep current access", role: .cancel) {}
      Button("Give full access") { Task { await store.setAccess(machine, .full) } }
    } message: { _ in Text(ComputerAccessLevel.confirmMessage) }
  }

  private func machines(_ value: PairedComputers) -> some View {
    Section {
      if value.machines.isEmpty { ServiceWords(title: "No computers yet", help: "Add one so bots can work with your folders, tools, Codex or Claude Code.") }
      #if os(macOS)
      SettingsPageLink { UseThisMacView(room: room) } label: { Label("Use this Mac", systemImage: "laptopcomputer").foregroundStyle(Palette.primary) }
        .accessibilityIdentifier("settings.computers.useThisMac")
      #endif
      SettingsPageLink { AddComputerView(room: room) } label: { Label("Add a computer", systemImage: "plus").foregroundStyle(Palette.primary) }
        .accessibilityIdentifier("settings.computers.add")
    } header: {
      Text("Your computers")
    } footer: {
      ModelsFootnote(lines: [.init(text: ComputersStore.onlyYours)])
    }
  }

  private func details(_ machine: PairedMachine, _ value: PairedComputers) -> some View {
    Section {
      VStack(alignment: .leading, spacing: 3) {
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        layout {
          Text(machine.title).font(.body.weight(.medium))
          if !size.isAccessibilitySize { Spacer(minLength: 8) }
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            ServiceDot(tone: machine.tone)
            Text(machine.status).font(.footnote).foregroundStyle(Palette.muted)
          }
        }
        ForEach([machine.platformLine, machine.readyLine, machine.botsLine(value.botNames).map { $0 == "All bots" ? $0 : "Bots: \($0)" }, machine.boundaryLine].compactMap { $0 }, id: \.self) {
          Text($0).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
      .opacity(machine.revoked ? 0.6 : 1)
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("settings.computers.machine.\(machine.id)")
      if !machine.revoked {
        access(machine)
        tools(machine)
        ServiceActions {
          Button(page.pending == ComputersStore.Key.revoke(machine.id) ? "Revoking…" : "Revoke…", role: .destructive) { revoking = machine }.disabled(!idle).accessibilityLabel("Revoke \(machine.title)")
            .accessibilityIdentifier("settings.computers.revoke.\(machine.id)")
        }
        ServiceOutcome(page: page, keys: [ComputersStore.Key.revoke(machine.id)])
      }
    }
  }

  @ViewBuilder private func access(_ machine: PairedMachine) -> some View {
    if let level = machine.access {
      VStack(alignment: .leading, spacing: 4) {
        Picker("Access", selection: Binding(get: { level }, set: { next in
          if next == .full { widening = machine } else { Task { await store.setAccess(machine, next) } }
        })) {
          ForEach(ComputerAccessLevel.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.menu)
        .disabled(!idle)
        .accessibilityLabel("Access for \(machine.title)")
        .accessibilityIdentifier("settings.computers.access.\(machine.id)")
        Text(machine.accessHelp).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        if level == .full { Text(ComputerAccessLevel.boundary).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
      }
      ServiceOutcome(page: page, keys: [ComputersStore.Key.access(machine.id)])
    } else {
      Text("The app can’t show this computer’s access.").font(.footnote).foregroundStyle(Palette.muted)
      WebLink(words: "Open it on the web", url: room.profile.address.url("/?settings=computers&from=app"))
    }
  }

  @ViewBuilder private func tools(_ machine: PairedMachine) -> some View {
    if !machine.tools.isEmpty {
      ServiceWords(title: "Tools on this computer", help: ComputersStore.toolsHelp)
      ForEach(machine.tools) { tool in
        Toggle(isOn: Binding(get: { tool.on }, set: { on in Task { await store.setTool(machine, tool.id, on) } })) {
          VStack(alignment: .leading, spacing: 2) {
            Text(tool.id).font(.callout.monospaced())
            if let help = tool.help { Text(help).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
          }
        }
        .disabled(!idle)
        .accessibilityLabel("Let bots use \(tool.id) on \(machine.title)")
        .accessibilityIdentifier("settings.computers.tool.\(machine.id).\(tool.id)")
      }
      ServiceOutcome(page: page, keys: [ComputersStore.Key.tools(machine.id)])
    }
  }

  private func botComputers(_ value: PairedComputers) -> some View {
    Section {
      if let budget = value.budget {
        LabeledContent { Text("On").foregroundStyle(Palette.muted) } label: { ServiceWords(title: "Usage", help: budget.usage) }
          .accessibilityIdentifier("settings.computers.usage")
      } else {
        ServiceWords(title: "Off", help: "Bots get their own computers once the server turns them on, with a usage budget.")
      }
    } header: {
      Text("Bot computers")
    } footer: {
      if let notice = value.budget?.notice, !notice.isEmpty { ModelsFootnote(lines: [.init(text: notice)]) }
    }
  }

  private func agents(_ value: PairedComputers) -> some View {
    Section {
      ForEach(value.agents) { agent in
        LabeledContent {
          HStack(spacing: 6) { ServiceDot(tone: agent.tone); Text(agent.status).font(.footnote).foregroundStyle(Palette.muted) }
        } label: { Text(agent.title) }
      }
      if value.agents.isEmpty { ServiceWords(title: "None yet", help: "Add a computer that has Codex or Claude Code installed.") }
    } header: {
      Text("Coding agents on your computers")
    } footer: {
      ModelsFootnote(lines: [.init(text: "Sign in on that computer itself, for example with claude auth login. Credentials stay there.")])
    }
  }
}
