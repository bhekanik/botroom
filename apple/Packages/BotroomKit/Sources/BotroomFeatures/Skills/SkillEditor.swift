import BotroomCore
import BotroomDesign
import SwiftUI

struct MySkillView: View {
  let room: RoomStore
  let id: String
  @State private var form: SkillForm?
  @Environment(\.dismiss) private var dismiss

  private var store: MySkillsStore { room.services.mySkills }
  private var page: ServicePage<MySkillDetail> { store.detail(id) }

  private struct Seen: Equatable { let revision: Int?; let busy: Bool }

  var body: some View {
    Form {
      if let form, let detail = page.value {
        SkillFields(form: form, detail: detail, busy: page.pending != nil)
        SkillSaveSection(form: form, page: page, keys: [MySkillsStore.Key.save], label: "Save changes", reload: { if let now = page.value { form.reload(now) } }) {
          Task { await store.save(form) }
        }
        ExistingSkillSections(room: room, form: form, detail: detail, page: page) { dismiss() }
      } else {
        Section { ServiceLoad(page: page, title: "Skill", failed: "Couldn’t load this skill") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle(page.value?.skill.name ?? "Skill")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    .scrollDismissesKeyboard(.interactively)
    #endif
    .safeAreaInset(edge: .bottom, spacing: 0) { SkillNotice(store: store) }
    .task { await page.watch() }
    .onChange(of: page.landedLate) { _, key in
      guard let key, let detail = page.value else { return }
      if key == MySkillsStore.Key.save { form?.reload(detail) }
      page.forget(key)
    }
    .onChange(of: Seen(revision: page.value?.skill.revision, busy: page.pending != nil), initial: true) { _, seen in
      guard !seen.busy, let detail = page.value else { return }
      if let form { form.follow(detail) } else { form = SkillForm(detail) }
    }
  }
}

struct NewSkillView: View {
  let room: RoomStore
  let importing: Bool
  @State private var form: SkillForm
  @State private var made: String?

  private var store: MySkillsStore { room.services.mySkills }
  private var page: ServicePage<MySkills> { store.page }
  private var target: MySkill? { form.bundle == nil ? nil : store.value?.skill(named: form.name) }
  private var keys: [String] { [MySkillsStore.Key.create] + (target.map { [MySkillsStore.Key.update($0.id)] } ?? []) }

  init(room: RoomStore, importing: Bool) {
    self.room = room
    self.importing = importing
    _form = State(initialValue: SkillForm(importing: importing))
  }

  var body: some View {
    if let made {
      MySkillView(room: room, id: made)
    } else if form.isWaiting {
      ImportSkillView(store: store, form: form)
    } else {
      Form {
        SkillFields(form: form, detail: nil, busy: page.pending != nil)
        if let target {
          Section {
            Text(target.isDeleted
              ? "You deleted a skill called \(target.name). Restore and update it with this import, and earlier versions stay in its history."
              : "You already have a skill called \(target.name). Update it with this import and earlier versions stay in its history.")
              .font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("settings.skill.target")
          }
        }
        SkillSaveSection(form: form, page: page, keys: keys, label: label, reload: nil) {
          Task {
            switch await store.save(form) {
            case .made(let id), .updated(let id): made = id
            case .saved, nil: break
            }
          }
        }
        ServicePageProblem(page: page)
      }
      .formStyle(.grouped)
      .navigationTitle(importing ? "Import a skill" : "New skill")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      .scrollDismissesKeyboard(.interactively)
      #endif
      .task { await page.watch() }
      .onChange(of: page.landedLate) { _, key in
        guard let key, keys.contains(key) else { return }
        made = store.value?.skill(named: form.name)?.id
        page.forget(key)
      }
    }
  }

  private var label: String {
    guard let target else { return "Add skill" }
    return target.isDeleted ? "Restore and update" : "Update \(target.name) to this version"
  }
}

struct SkillFields: View {
  @Bindable var form: SkillForm
  let detail: MySkillDetail?
  let busy: Bool
  @State private var adding = false

  var body: some View {
    if !form.warnings.isEmpty || form.notImported != nil {
      Section {
        ForEach(form.warnings, id: \.self) { Text($0).font(.footnote).fixedSize(horizontal: false, vertical: true) }
        if let words = form.notImported { Text(words).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
      }
    }
    Section {
      if let detail {
        Text(detail.skill.name).accessibilityIdentifier("settings.skill.name")
      } else {
        TextField("Name", text: $form.name, prompt: Text("Release notes").foregroundStyle(Palette.muted.opacity(0.55)))
          .labelsHidden()
          .onChange(of: form.name) { _, next in
            let fitted = ReplyText.prefix(next, SkillLimits.name)
            if fitted != next { form.name = fitted }
          }
          .accessibilityIdentifier("settings.skill.name")
      }
    } header: {
      Text("Name")
    } footer: {
      if let detail { ModelsFootnote(lines: [.init(text: "Bots find it as \(detail.skill.modelId). The name is fixed so past runs stay traceable.")]) }
    }
    Section {
      MessageTextEditor(text: $form.description, label: "When to use it", identifier: "settings.skill.description", font: Typography.body).frame(height: 96)
    } header: {
      Text("When to use it")
    } footer: {
      SkillCount(words: "The only part a bot reads before it decides to load the skill.",
                 count: "\(SkillLimits.number(form.descriptionLength)) / \(SkillLimits.number(SkillLimits.description))", over: form.descriptionTooLong)
    }
    Section {
      MessageTextEditor(text: $form.body, label: "Instructions", identifier: "settings.skill.body", font: Typography.mono).frame(height: 260)
    } header: {
      Text("Instructions")
    } footer: {
      VStack(alignment: .leading, spacing: 4) {
        SkillCount(words: "Plain text a bot treats as guidance, never as permission. No credentials.",
                   count: "\(SkillLimits.number(form.bodyBytes)) / \(SkillLimits.number(SkillLimits.body)) bytes", over: form.bodyTooLong)
        ModelsFootnote(lines: [.init(text: "Every group this bot is in can read this.")])
      }
    }
    if let bundle = form.bundle {
      SkillFilesSection(files: bundle.files, skipped: form.skipped)
    } else if let detail, !detail.bundleFiles.isEmpty {
      SkillFilesSection(files: detail.bundleFiles, skipped: [])
    }
    if form.bundle == nil { supportFiles }
    let metadata = form.metadata.isEmpty ? detail?.metadata ?? [] : form.metadata
    if !metadata.isEmpty {
      Section("From the frontmatter") {
        ForEach(metadata) { row in
          LabeledContent { Text(row.value).font(.footnote.monospaced()).textSelection(.enabled) } label: { Text(row.key).font(.footnote.monospaced()).foregroundStyle(Palette.muted) }
        }
      }
    }
  }

  private var supportFiles: some View {
    Section {
      if form.files.isEmpty {
        Text("Optional reference notes a bot can read after loading the skill, like references/style.md.").font(.footnote).foregroundStyle(Palette.muted)
          .fixedSize(horizontal: false, vertical: true)
      }
      ForEach(form.files) { file in
        ServiceWords(title: file.path, help: file.help)
        ServiceActions {
          Button("Remove") { form.remove(file) }.disabled(busy).accessibilityLabel("Remove \(file.path)")
        }
      }
      ServiceActions {
        Button("Add files") { adding = true }.disabled(busy || !form.canAddFiles).accessibilityIdentifier("settings.skill.addFiles")
      }
      .fileImporter(isPresented: $adding, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
        guard case .success(let urls) = result else { return }
        Task { form.add(await Task.detached { SkillPicking.files(urls) }.value) }
      }
      ServiceProblem(message: form.problem)
    } header: {
      Text("Support files")
    }
  }
}

private struct SkillCount: View {
  let words: String
  let count: String
  let over: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(words)
      Text(count).monospacedDigit()
    }
    .font(.footnote.weight(.regular))
    .foregroundStyle(over ? Palette.destructive : Palette.muted)
    .frame(maxWidth: .infinity, alignment: .leading)
    .multilineTextAlignment(.leading)
  }
}

struct SkillSaveSection<Value: Sendable>: View {
  let form: SkillForm
  let page: ServicePage<Value>
  let keys: [String]
  let label: String
  let reload: (() -> Void)?
  let save: () -> Void

  var body: some View {
    Section {
      if form.isStale {
        ServiceProblem(message: MySkillsStore.stale)
        if let reload { Button("Reload", action: reload).accessibilityIdentifier("settings.skill.reload") }
      }
      if !form.isStale { ServiceOutcome(page: page, keys: keys) }
      ServiceActions {
        Button(keys.contains { page.pending == $0 } ? "Saving…" : label, action: save).disabled(!page.canChange || page.pending != nil || !form.canSave).accessibilityIdentifier("settings.skill.save")
      }
    }
  }
}

struct SkillFilesSection: View {
  let files: [SkillBundleFile]
  let skipped: [SkippedSkillFile]

  private var folders: [(name: String, files: [SkillBundleFile])] {
    var names: [String] = []
    for file in files { if let folder = file.folder, !names.contains(folder) { names.append(folder) } }
    return names.map { name in (name, files.filter { $0.folder == name }) }
  }

  var body: some View {
    Section {
      if files.isEmpty {
        Text("Only SKILL.md. There are no other files.").font(.footnote).foregroundStyle(Palette.muted)
      } else {
        ForEach(SkillBundleFile.Kind.allCases, id: \.self) { kind in
          let some = files.filter { $0.type == kind }
          LabeledContent(kind.label, value: "\(SkillLimits.number(some.count)) · \(total(some))")
        }
        ForEach(folders, id: \.name) { folder in
          DisclosureGroup {
            ForEach(folder.files) { row($0) }
          } label: {
            LabeledContent("\(folder.name)/", value: "\(SkillLimits.files(folder.files.count)) · \(total(folder.files))")
          }
        }
        ForEach(files.filter { $0.folder == nil }) { row($0) }
      }
      if !skipped.isEmpty {
        DisclosureGroup("Not imported (\(SkillLimits.number(skipped.count)))") {
          ForEach(Array(skipped.enumerated()), id: \.offset) { ServiceWords(title: $1.path, help: $1.reason) }
        }
      }
    } header: {
      Text("Files · \(SkillLimits.files(files.count)) · \(total(files))")
    }
  }

  private func total(_ files: [SkillBundleFile]) -> String { SkillLimits.size(files.reduce(0) { $0 + $1.bytes }) }

  private func row(_ file: SkillBundleFile) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(systemName: file.type.symbol).foregroundStyle(Palette.muted).frame(width: 20).accessibilityHidden(true)
      ServiceWords(title: file.name, help: "\(file.type.note) · \(SkillLimits.size(file.bytes))")
    }
    .accessibilityElement(children: .combine)
  }
}

struct ExistingSkillSections: View {
  let room: RoomStore
  let form: SkillForm
  let detail: MySkillDetail
  let page: ServicePage<MySkillDetail>
  let deleted: () -> Void
  @State private var deleting = false

  private var store: MySkillsStore { room.services.mySkills }
  private var idle: Bool { page.canChange && page.pending == nil }
  private var skill: MySkill { detail.skill }

  var body: some View {
    Section {
      Toggle(isOn: Binding(get: { skill.isActive }, set: { on in Task { await store.set(skill.id, on ? .enable : .disable, form: form) } })) {
        ServiceWords(title: "Use this skill", help: skill.isActive ? "Bots can load it." : "Off. Bots can’t load it.")
      }
      .accessibilityIdentifier("settings.skill.active")
      Toggle(isOn: Binding(get: { skill.scope.all }, set: { on in Task { await store.choose(skill.id, bots: [:], all: on, form: form) } })) {
        ServiceWords(title: "Every bot", help: "Your bots that aren’t set below follow this.")
      }
      .accessibilityIdentifier("settings.skill.all")
      ForEach(room.bots) { bot in
        Toggle(isOn: Binding(get: { skill.scope.includes(bot.id) }, set: { on in
          Task { await store.choose(skill.id, bots: [bot.id: on == skill.scope.all ? Bool?.none : on], form: form) }
        })) {
          HStack(spacing: 10) {
            RosterFace(bot: bot, size: 24)
            Text(bot.name)
          }
        }
        .accessibilityIdentifier("settings.skill.bot.\(bot.id)")
      }
      ServiceOutcome(page: page, keys: [MySkillsStore.Key.state, MySkillsStore.Key.scope])
    } header: {
      Text("Use it")
    } footer: {
      ModelsFootnote(lines: [.init(text: "Only your own requests load your skills. Other people on a shared bot can’t load them.")])
    }
    .disabled(!idle)
    Section {
      DisclosureGroup("Versions (\(detail.versions.count))") {
        ForEach(detail.versions) { version in
          LabeledContent {
            if version.n == skill.version {
              Text("Current").foregroundStyle(Palette.muted)
            } else {
              Button(page.pending == MySkillsStore.Key.version(version.n) ? "Restoring…" : "Restore") {
                Task { if await store.restoreVersion(skill.id, version.n, form: form), let now = page.value { form.reload(now) } }
              }
                .disabled(!idle).accessibilityLabel("Restore version \(version.n)")
            }
          } label: {
            ServiceWords(title: "Version \(version.n)", help: "\(version.source) · \(version.date.formatted(date: .abbreviated, time: .shortened))")
          }
        }
        ServiceOutcome(page: page, keys: detail.versions.map { MySkillsStore.Key.version($0.n) })
      }
      .accessibilityIdentifier("settings.skill.versions")
      DisclosureGroup("History") {
        ForEach(detail.audit) { row in
          Text("\(row.action) · revision \(row.revision) · \(row.date.formatted(date: .abbreviated, time: .shortened))").font(.footnote).foregroundStyle(Palette.muted)
        }
      }
    }
    Section {
      ServiceActions {
        Button(deleting ? "Deleting…" : "Delete skill", role: .destructive) {
          deleting = true
          Task {
            let removed = await store.set(skill.id, .archive, form: form)
            deleting = false
            if removed { deleted() }
          }
        }
        .disabled(!idle)
        .accessibilityIdentifier("settings.skill.delete")
      }
    } footer: {
      ModelsFootnote(lines: [.init(text: "You can restore it later.")])
    }
  }
}
