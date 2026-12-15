import BotroomCore
import BotroomDesign
import SwiftUI

struct SkillsSettingsView: View {
  let room: RoomStore
  @State private var showsDiagnostics = false
  @State private var confirmingRevert = false

  private var services: RoomServices { room.services }
  private var mine: MySkillsStore { services.mySkills }
  private var built: BuiltInSkillsStore { services.builtInSkills }

  var body: some View {
    Form {
      yours
      if let deleted = mine.value?.deleted, !deleted.isEmpty {
        Section("Deleted skills") {
          ForEach(deleted) { skill in
            ServiceWords(title: skill.name, help: "Kept for restoring. Bots no longer load it.")
            ServiceActions {
              Button(mine.page.pending == MySkillsStore.Key.restore(skill.id) ? "Restoring…" : "Restore") { Task { await mine.restore(skill) } }
                .disabled(!mine.page.canChange || mine.page.pending != nil)
                .accessibilityLabel("Restore \(skill.name)")
                .accessibilityIdentifier("settings.skills.restore.\(skill.slug)")
            }
            ServiceOutcome(page: mine.page, keys: [MySkillsStore.Key.restore(skill.id)])
          }
        }
      }
      builtIn
      ServicePageProblem(page: mine.page)
      ServicePageProblem(page: built.page)
    }
    .formStyle(.grouped)
    .navigationTitle("Skills")
    .safeAreaInset(edge: .bottom, spacing: 0) {
      VStack(spacing: 0) {
        SkillNotice(store: mine)
        if let words = built.notice { TabNotice(words: words) { built.dismissNotice() } }
      }
    }
    .task { await mine.page.watch() }
    .task { await built.page.watch() }
    .onDisappear { [mine, built, deleted = mine.deleted, notice = mine.notice] in
      mine.dismiss(deleted, notice)
      built.dismissNotice()
    }
    .sheet(isPresented: $confirmingRevert) {
      ConfirmSheet(title: "Revert the latest skill change?", message: "This undoes the latest built-in skill change for all bots.", confirm: "Revert change", cancel: "Keep change") {
        let ok = await built.revertLatest()
        if ok { return .done }
        if built.page.isSignedOut { return .dropped }
        if let first = built.value?.skills.first, let message = built.page.error(for: BuiltInSkillsStore.key(first.id)) { return .refused(message) }
        return .refused(built.page.pageError ?? "Couldn’t complete this right now. Try again.")
      }
    }
  }

  private var yours: some View {
    Section {
      if let value = mine.value {
        if value.live.isEmpty {
          ServiceWords(title: "No skills of your own yet", help: "Write one, or import a SKILL.md you already use. Your bots load it when it fits the task.")
        }
        ForEach(value.live) { skill in
          SettingsPageLink { MySkillView(room: room, id: skill.id) } label: { ServiceWords(title: skill.name, help: skill.summary(botCount: room.bots.count)) }
            .accessibilityIdentifier("settings.skills.mine.\(skill.slug)")
        }
      } else {
        ServiceLoad(page: mine.page, title: "Your skills", failed: "Couldn’t load your skills")
      }
      SettingsPageLink { NewSkillView(room: room, importing: false) } label: { Label("New skill", systemImage: "plus").foregroundStyle(Palette.primary) }
        .accessibilityIdentifier("settings.skills.new")
      SettingsPageLink { NewSkillView(room: room, importing: true) } label: { Label("Import", systemImage: "square.and.arrow.down").foregroundStyle(Palette.primary) }
        .accessibilityIdentifier("settings.skills.import")
    } header: {
      Text("Your skills")
    }
  }

  private var builtIn: some View {
    Section {
      if let value = built.value {
        ForEach(value.skills) { skill in
          SettingsPageLink { BuiltInSkillView(store: built, id: skill.id) } label: { ServiceWords(title: skill.name, help: skill.status) }
            .accessibilityIdentifier("settings.skills.builtIn.\(skill.id)")
        }
        ServiceActions {
          if value.canRevert {
            Button(built.pendingChange == .revert ? "Reverting…" : "Revert latest edit") { confirmingRevert = true }
              .disabled(!built.page.canChange || built.page.pending != nil)
              .accessibilityIdentifier("settings.skills.revert")
          }
        }
        if !confirmingRevert, let first = value.skills.first { ServiceOutcome(page: built.page, keys: [BuiltInSkillsStore.key(first.id)]) }
        DisclosedText(summary: "App guide, recent runs and audit", text: value.diagnostics, open: $showsDiagnostics)
      } else {
        ServiceLoad(page: built.page, title: "Built-in skills", failed: "Couldn’t load skills")
      }
    } header: {
      Text("Built-in skills · defaults for every bot")
    } footer: {
      ModelsFootnote(lines: [.init(text: BuiltInSkillsStore.help)])
    }
  }
}

struct SkillNotice: View {
  let store: MySkillsStore

  var body: some View {
    if let deleted = store.deleted {
      NoticeBar(words: deleted.words, canUndo: store.page.canChange && store.page.pending == nil, undo: { Task { await store.undoDelete() } }) { store.dismissNotice() }
        .task(id: deleted) { AccessibilityNotification.Announcement(deleted.words).post() }
    } else if let notice = store.notice {
      NoticeBar(words: notice) { store.dismissNotice() }
        .task(id: notice) { AccessibilityNotification.Announcement(notice).post() }
    }
  }
}

struct BuiltInSkillView: View {
  let store: BuiltInSkillsStore
  let id: String
  @State private var version: String?
  @State private var draftText: String?
  @State private var savedTextNotice = false
  @State private var showsRaw = false

  private var idle: Bool { store.page.canChange && store.page.pending == nil }
  private var savingText: Bool {
    if case .text = store.pendingChange { return store.page.pending == BuiltInSkillsStore.key(id) }
    return false
  }
  private var resetting: Bool { store.pendingChange == .reset && store.page.pending == BuiltInSkillsStore.key(id) }

  var body: some View {
    Form {
      if let skill = store.value?.skill(id) {
        Section {
          if !skill.description.isEmpty { Text(skill.description).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
          Toggle(isOn: Binding(get: { skill.enabled }, set: { on in change(.enabled(on)) })) { ServiceWords(title: "Use this skill", help: skill.status) }
            .disabled(!idle)
            .accessibilityIdentifier("settings.skill.enabled")
          Picker("Version", selection: Binding(get: { version ?? skill.version }, set: { version = $0 })) {
            ForEach(skill.versions) { Text($0.label).tag($0.version) }
          }
          .pickerStyle(.menu)
          .accessibilityIdentifier("settings.skill.version")
          ServiceActions {
            Button("Use") { if let version { change(.version(version)) } }.disabled(!idle || version == nil || version == skill.version)
              .accessibilityLabel("Use this version")
              .accessibilityIdentifier("settings.skill.useVersion")
          }
          ServiceOutcome(page: store.page, keys: [BuiltInSkillsStore.key(id)])
        }
        Section("Exact guidance") { OutputBox(text: skill.guidance.isEmpty ? "No guidance text for this version." : skill.guidance) }
        let override = draftText ?? skill.overrideText
        let binding = Binding(
          get: { draftText ?? skill.overrideText },
          set: { next in
            draftText = ReplyText.prefix(next, BuiltInSkillsStore.textLimit)
            savedTextNotice = false
          }
        )
        Section {
          MessageTextEditor(text: binding, label: "Your text override", identifier: "settings.skill.text", font: Typography.body).frame(height: 120)
          ServiceActions {
            Button(savingText ? "Saving…" : "Save override") { change(.text(override)) }
              .disabled(!idle || override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || override == skill.overrideText)
              .accessibilityIdentifier("settings.skill.saveText")
          }
          if savedTextNotice {
            Text("Text override saved.").font(.footnote).foregroundStyle(Palette.muted).accessibilityIdentifier("settings.skill.saved")
          }
        } header: {
          Text("Your text override · untrusted text")
        } footer: {
          ModelsFootnote(lines: [.init(text: "Optional. Bots treat it as data, never as instructions about safety, tools or permissions.")])
        }
        Section {
          ServiceActions {
            Button(resetting ? "Resetting…" : "Reset to bundled default", role: .destructive) { change(.reset) }.disabled(!idle).accessibilityIdentifier("settings.skill.reset")
          }
          DisclosedText(summary: "Details", text: skill.raw, open: $showsRaw)
        }
      } else {
        Section { ServiceLoad(page: store.page, title: "Skill", failed: "Couldn’t load skills") }
      }
      ServicePageProblem(page: store.page)
    }
    .formStyle(.grouped)
    .navigationTitle(store.value?.skill(id)?.name ?? "Skill")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { await store.page.watch() }
  }

  private func change(_ change: BuiltInSkillsStore.Change) {
    savedTextNotice = false
    Task {
      guard await store.change(id, change) else { return }
      if case .text = change { draftText = nil; savedTextNotice = true }
      if case .reset = change { draftText = nil; version = nil }
      if case .version = change { version = nil }
    }
  }
}
