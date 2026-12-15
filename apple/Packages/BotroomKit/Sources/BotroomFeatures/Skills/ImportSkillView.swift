import BotroomCore
import BotroomDesign
import SwiftUI
import UniformTypeIdentifiers

struct ImportSkillView: View {
  let store: MySkillsStore
  let form: SkillForm
  @State private var picking: Source?
  @State private var picked = PickedSkillFiles()
  @State private var pasted = ""
  @State private var reading = false
  @State private var problem: String?
  @State private var visit = 0

  enum Source { case zip, folder, files }

  private var pastedText: String { pasted.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var sending: [SkillFile] { pastedText.isEmpty ? picked.files : SkillPicking.pasted(pasted) }

  var body: some View {
    Form {
      Section {
        ServiceActions {
          Button("Choose a zip…") { picking = .zip }.accessibilityIdentifier("settings.skill.import.zip")
          Button("Choose a folder…") { picking = .folder }.accessibilityIdentifier("settings.skill.import.folder")
          Button("Choose SKILL.md…") { picking = .files }.accessibilityIdentifier("settings.skill.import.files")
        }
        .disabled(reading)
        if reading { Text("Reading the skill…").font(.footnote).foregroundStyle(Palette.muted) }
      } footer: {
        ModelsFootnote(lines: [.init(text: "Bring a skill you already use in Claude or Codex: a zip of it, its folder, or just its SKILL.md. Every file comes with it, up to 500 files and 25 MB. Bots read references when they need them; scripts are stored and never run.")])
      }
      if !picked.files.isEmpty, pastedText.isEmpty {
        Section("Ready to read") {
          ForEach(picked.files) { ServiceWords(title: $0.path, help: "\(SkillLimits.number($0.bytes)) bytes") }
        }
      }
      Section {
        MessageTextEditor(text: $pasted, label: "Paste a SKILL.md", identifier: "settings.skill.import.paste", font: Typography.mono).frame(height: 180)
      } header: {
        Text("Or paste a SKILL.md")
      }
      Section {
        ServiceProblem(message: problem)
        ServiceActions {
          Button("Read skill", action: read).disabled(reading || sending.isEmpty).accessibilityIdentifier("settings.skill.import.read")
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Import a skill")
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    .scrollDismissesKeyboard(.interactively)
    #endif
    .fileImporter(isPresented: Binding(get: { picking != nil }, set: { if !$0 { picking = nil } }), allowedContentTypes: types, allowsMultipleSelection: picking == .files) { [picking] result in
      guard case .success(let urls) = result, let first = urls.first else { return }
      switch picking {
      case .zip: bring { SkillPicking.zip(first) }
      case .folder: bring { SkillPicking.folder(first) }
      case .files, nil: Task {
        picked = await Task.detached { SkillPicking.files(urls) }.value
        pasted = ""
      }
      }
    }
    .onDisappear { visit += 1 }
  }

  private var types: [UTType] {
    switch picking {
    case .zip: [.zip]
    case .folder: [.folder]
    case .files, nil: [.item]
    }
  }

  private func bring(_ read: @escaping @Sendable () -> ServiceRead<PickedSkillZip>) {
    start { mine in
      switch await Task.detached(operation: read).value {
      case .value(let zip):
        let reply = await store.upload(zip.zip)
        guard mine == visit else { return }
        if case .value(let preview) = reply { form.take(preview, skipped: zip.skipped) } else if case .failed(let message) = reply { problem = message }
      case .failed(let message): if mine == visit { problem = message }
      case .dropped: break
      }
    }
  }

  private func read() {
    let files = sending, skipped = picked.skipped
    start { mine in
      let reply = await store.parse(files)
      guard mine == visit else { return }
      if case .value(let parsed) = reply { form.take(parsed, skipped: skipped) } else if case .failed(let message) = reply { problem = message }
    }
  }

  private func start(_ work: @escaping (Int) async -> Void) {
    guard !reading else { return }
    reading = true
    problem = nil
    let mine = visit
    Task {
      await work(mine)
      reading = false
    }
  }
}
