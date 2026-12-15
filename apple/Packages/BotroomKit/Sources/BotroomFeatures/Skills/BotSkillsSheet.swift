import BotroomCore
import BotroomDesign
import SwiftUI

struct BotSkillsSheet: View {
  let botId: String
  let name: String
  let mine: Bool
  let room: RoomStore
  var openSettings: (SettingsPlace) -> Void = { _ in }
  @State private var showsDiagnostics = false
  @State private var confirmingRevert = false
  @Environment(\.dismiss) private var dismiss

  private var built: BuiltInSkillsStore { room.skills(forBot: botId) }
  private var yours: MySkillsStore { room.services.mySkills }

  var body: some View {
    NavigationStack {
      Form { ProfileRows {
        Section {
          Text("Guidance \(name) can load. Overrides here apply to \(name) only; untrusted text can't add scripts, hooks or permissions.")
            .font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
        yourSkills
        builtIn
        ServicePageProblem(page: built.page)
      } }
      .groupForm()
      .navigationTitle("Skills")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("botSkills.done") } }
      .safeAreaInset(edge: .bottom, spacing: 0) { if let words = built.notice { TabNotice(words: words) { built.dismissNotice() } } }
      .task { await built.page.watch() }
      .task { await yours.page.watch() }
      .onDisappear { built.dismissNotice() }
    }
    .sheet(isPresented: $confirmingRevert) {
      ConfirmSheet(title: "Revert the latest skill change?", message: "This undoes the latest skill change for \(name).", confirm: "Revert change", cancel: "Keep change") {
        let ok = await built.revertLatest()
        if ok { return .done }
        if built.page.isSignedOut { return .dropped }
        if let first = built.value?.skills.first, let message = built.page.error(for: BuiltInSkillsStore.key(first.id)) { return .refused(message) }
        return .refused(built.page.pageError ?? "Couldn’t complete this right now. Try again.")
      }
    }
    .profileSheetSize()
  }

  @ViewBuilder private var yourSkills: some View {
    Section {
      if let value = yours.value {
        let live = value.live
        if live.isEmpty {
          VStack(alignment: .leading, spacing: 4) {
            Text("You haven’t added a skill yet.").font(.footnote).foregroundStyle(Palette.muted)
            Button("Write or import one in Settings") { openSettings(.skills) }
              .buttonStyle(.plain)
              .font(.footnote).foregroundStyle(Palette.primary)
              .accessibilityIdentifier("botSkills.settings")
          }
        }
        ForEach(live) { skill in
          let on = skill.isActive && skill.scope.includes(botId)
          if skill.isActive {
            Toggle(isOn: Binding(get: { on }, set: { next in Task { await yours.choose(skill, forBot: botId, on: next) } })) {
              ServiceWords(title: skill.name, help: "Yours · v\(skill.version)")
            }
            .disabled(!yours.page.canChange || yours.page.pending != nil)
            .accessibilityLabel("\(on ? "Turn off" : "Turn on") \(skill.name) for \(name)")
            .accessibilityIdentifier("botSkills.mine.\(skill.slug)")
          } else {
            HStack {
              VStack(alignment: .leading, spacing: 2) {
                Text(skill.name)
                Button("Yours · switched off in Settings") { openSettings(.skills) }
                  .buttonStyle(.plain)
                  .font(.footnote).foregroundStyle(Palette.primary)
                  .accessibilityIdentifier("botSkills.mine.settings.\(skill.slug)")
              }
              Spacer()
              Toggle("", isOn: .constant(false))
                .labelsHidden()
                .disabled(true)
                .accessibilityLabel("Turn on \(skill.name) for \(name)")
                .accessibilityIdentifier("botSkills.mine.\(skill.slug)")
            }
          }
          ServiceOutcome(page: yours.page, keys: [MySkillsStore.botKey(skill.id)])
        }
      } else {
        ServiceLoad(page: yours.page, title: "Your skills", failed: "Couldn’t load your skills.")
      }
    } header: {
      Text("Your skills")
    } footer: {
      if yours.value?.live.isEmpty == false { ModelsFootnote(lines: [.init(text: "Only you load these. Other people on this bot never do.")]) }
    }
  }

  @ViewBuilder private var builtIn: some View {
    Section {
      if let value = built.value {
        if value.skills.isEmpty { Text("No skills in the catalog.").foregroundStyle(Palette.muted) }
        ForEach(value.skills) { skill in
          NavigationLink { BotSkillView(store: built, id: skill.id, name: name, mine: mine) } label: {
            ServiceWords(title: skill.name, help: "\(skill.enabled ? "On" : "Off") · \(skill.place)")
          }
          .accessibilityIdentifier("botSkills.builtIn.\(skill.id)")
        }
        if mine, value.canRevert {
          ServiceActions {
            Button(built.pendingChange == .revert ? "Reverting…" : "Revert the latest change") { confirmingRevert = true }
              .disabled(!built.page.canChange || built.page.pending != nil)
              .accessibilityIdentifier("botSkills.revert")
          }
        }
        if !confirmingRevert, let first = value.skills.first { ServiceOutcome(page: built.page, keys: [BuiltInSkillsStore.key(first.id)]) }
        DisclosedText(summary: "App guide, recent runs and audit", text: value.diagnostics, open: $showsDiagnostics)
      } else {
        ServiceLoad(page: built.page, title: "Built-in skills", failed: "Couldn’t load skills.")
      }
    } header: {
      Text("Built-in skills")
    } footer: {
      if !mine { ModelsFootnote(lines: [.init(text: BotSkillView.ownerOnly)]) }
    }
  }
}

struct BotSkillView: View {
  static let ownerOnly = "Only this bot’s owner can change it."

  let store: BuiltInSkillsStore
  let id: String
  let name: String
  let mine: Bool
  @State private var version: String?
  @State private var draftText: String?
  @State private var savedTextNotice = false
  @State private var lastChangeWasText = false
  @State private var showsRaw = false

  private var idle: Bool { mine && store.page.canChange && store.page.pending == nil }
  private var savingText: Bool {
    if case .text = store.pendingChange { return store.page.pending == BuiltInSkillsStore.key(id) }
    return false
  }
  private var resetting: Bool { store.pendingChange == .reset && store.page.pending == BuiltInSkillsStore.key(id) }

  var body: some View {
    Form { ProfileRows {
      if let skill = store.value?.skill(id) {
        Section {
          if !skill.description.isEmpty { Text(skill.description).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
          Toggle(isOn: Binding(get: { skill.enabled }, set: { on in change(.enabled(on)) })) { ServiceWords(title: "Use this skill", help: skill.place) }
            .disabled(!idle)
            .accessibilityLabel("\(skill.enabled ? "Disable" : "Enable") \(skill.name)")
            .accessibilityIdentifier("botSkill.enabled")
          if let global = skill.global {
            Text("Global default: \(global.enabled ? "enabled" : "disabled") at \(global.version)").font(.footnote).foregroundStyle(Palette.muted)
          }
          if skill.versions.count > 1 {
            Picker("Version", selection: Binding(get: { version ?? skill.version }, set: { version = $0 })) {
              ForEach(skill.versions) { Text($0.label).tag($0.version) }
            }
            .pickerStyle(.menu)
            .disabled(!mine)
            .accessibilityLabel("\(skill.name) version")
            .accessibilityIdentifier("botSkill.version")
            ServiceActions {
              Button("Use version") { if let version { change(.version(version)) } }.disabled(!idle || version == nil || version == skill.version)
                .accessibilityIdentifier("botSkill.useVersion")
            }
          }
          if let message = store.page.error(for: BuiltInSkillsStore.key(id)) {
            ServiceProblem(message: lastChangeWasText ? "\(message) Your unsaved text stays here." : message)
            if message == ServicePage<BuiltInSkills>.unconfirmed {
              Button("Check again") { Task { await store.page.refresh() } }.disabled(store.page.busy).accessibilityIdentifier("botSkill.retry")
            }
          }
        } footer: {
          if !mine { ModelsFootnote(lines: [.init(text: Self.ownerOnly)]) }
        }
        if mine {
        let override = draftText ?? skill.overrideText
        let binding = Binding(
          get: { draftText ?? skill.overrideText },
          set: { next in
            draftText = ReplyText.prefix(next, BuiltInSkillsStore.textLimit)
            savedTextNotice = false
          }
        )
        Section {
          MessageTextEditor(text: binding, label: "\(skill.name) owner text", identifier: "botSkill.text", font: Typography.body).frame(height: 120)
          ServiceActions {
            if skill.inherited == false {
              Button(resetting ? "Resetting…" : "Reset to inherited") { change(.reset) }.disabled(!idle).accessibilityIdentifier("botSkill.reset")
            }
            Button(savingText ? "Saving…" : "Save text override") { change(.text(override)) }
              .disabled(!idle || override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || override == skill.overrideText)
              .accessibilityIdentifier("botSkill.saveText")
          }
          if savedTextNotice {
            Text("Text override saved.").font(.footnote).foregroundStyle(Palette.muted).accessibilityIdentifier("botSkill.saved")
          }
        } footer: {
          ModelsFootnote(lines: [.init(text: "Optional owner text override (untrusted: no scripts, hooks or permissions)")])
        }
        }
        Section { DisclosedText(summary: "Exact guidance, source, licence and hash", text: skill.raw, open: $showsRaw) }
      } else {
        Section { ServiceLoad(page: store.page, title: "Skill", failed: "Couldn’t load skills.") }
      }
      ServicePageProblem(page: store.page)
    } }
    .groupForm()
    .navigationTitle(store.value?.skill(id)?.name ?? "Skill")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { await store.page.watch() }
  }

  private func change(_ change: BuiltInSkillsStore.Change) {
    if case .text = change { lastChangeWasText = true } else { lastChangeWasText = false }
    savedTextNotice = false
    Task {
      guard await store.change(id, change) else { return }
      if case .text = change { draftText = nil; savedTextNotice = true }
      if case .reset = change { draftText = nil; version = nil }
      if case .version = change { version = nil }
    }
  }
}
