import BotroomCore
import BotroomDesign
import SwiftUI

struct ModelsSettingsView: View {
  let room: RoomStore

  private var settings: ModelsStore { room.models }
  private var services: RoomServices { room.services }

  var body: some View {
    Form {
      ProvidersSection(room: room)
      PickersSection(room: room)
      if settings.errorTarget == nil || settings.value == nil, let error = settings.error {
        Section { ModelsProblem(message: error, settings: settings) }
      }
      if let value = settings.value {
        if let newBot = value.newBot { NewBotModelSection(settings: settings, value: value, entry: newBot) }
        ForEach(BackgroundJob.allCases, id: \.self) { job in
          if let entry = value.background[job] {
            BackgroundModelSection(settings: settings, value: value, job: job, entry: entry)
          }
        }
        if let fallback = value.fallback {
          FallbackModelsSection(settings: settings, value: value, fallback: fallback, doctor: value.hasDoctor ? room.profile.address.url("/doctor") : nil)
        }
      } else if settings.busy {
        Section { Text("Reading your settings…").foregroundStyle(.secondary) }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Models")
    .task { await settings.watch() }
    .task { await services.chatGPT.page.watch() }
    .task { await services.openRouter.page.watch() }
    .task { await services.customProviders.page.watch() }
    .task { await services.tools.workspace.watch() }
  }
}

struct ModelsProblem: View {
  let message: String
  let settings: ModelsStore

  var body: some View {
    Text(message).foregroundStyle(Palette.destructive).accessibilityIdentifier("settings.models.problem")
    Button("Check again") { Task { await settings.refresh() } }
      .disabled(settings.busy)
      .accessibilityIdentifier("settings.models.retry")
  }
}

struct ModelsOutcome: View {
  let target: ModelsTarget
  let settings: ModelsStore

  var body: some View {
    if let undo = settings.undo, undo.target == target {
      HStack {
        Text(undo.words).foregroundStyle(Palette.muted)
        Spacer()
        Button("Undo") { Task { await settings.undoLast() } }
          .foregroundStyle(Palette.primary)
          .disabled(!settings.canChange)
          .accessibilityIdentifier("settings.models.undo")
      }
    }
    if let error = settings.error(for: target) { ModelsProblem(message: error, settings: settings) }
  }
}

struct ModelsFootnote: View {
  let lines: [Line]
  struct Line: Hashable {
    let text: String
    var problem = false
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(lines, id: \.self) { line in
        Text(line.text).foregroundStyle(line.problem ? Palette.destructive : Palette.muted)
      }
    }
    .font(.footnote.weight(.regular))
    .frame(maxWidth: .infinity, alignment: .leading)
    .multilineTextAlignment(.leading)
  }
}

private struct NewBotModelSection: View {
  let settings: ModelsStore
  let value: ModelsSnapshot
  let entry: ModelsSnapshot.NewBot
  private let builtIn = "Built-in default"

  var body: some View {
    let chosen = settings.selection(.newBot)
    Section {
      if value.owner {
        SettingsPageLink {
          ModelPicker(title: "New bots", entries: value.entries(current: [chosen], workspace: true), special: builtIn,
                      selection: chosen, specialSelected: chosen == nil, canChange: settings.canChange) { ref in
            Task { await settings.set(.newBot(ref)) }
          }
        } label: { row(chosen) }
        .accessibilityIdentifier("settings.models.newBot")
      } else {
        row(chosen).accessibilityIdentifier("settings.models.newBot")
      }
      ModelsOutcome(target: .newBot, settings: settings)
    } header: {
      Text("Default models")
    } footer: {
      ModelsFootnote(lines: lines)
    }
  }

  private func row(_ chosen: ModelRef?) -> some View {
    LabeledContent("New bots", value: entry.unavailable && settings.pending?.target != .newBot ? "Choose a model" : chosen.map(value.name(of:)) ?? builtIn)
  }

  private var lines: [ModelsFootnote.Line] {
    var lines: [ModelsFootnote.Line] = []
    if entry.elsewhere == .route {
      lines.append(.init(text: "The subscription is unavailable. New bots keep the selected model and use its alternate provider."))
    } else if entry.unavailable {
      let next = entry.elsewhere == .list ? " It will use your fallback list." : ""
      lines.append(.init(text: "New bots’s model isn’t available.\(next)\(value.owner ? " Choose another here." : "")", problem: true))
    } else {
      lines.append(.init(text: "The conversation model a new bot starts with. Existing bots keep theirs."))
      lines.append(.init(text: "Using: \(entry.using ?? "no model available")"))
    }
    if !value.owner { lines.append(.init(text: "Only the workspace owner can change the new-bot model.")) }
    return lines
  }
}
