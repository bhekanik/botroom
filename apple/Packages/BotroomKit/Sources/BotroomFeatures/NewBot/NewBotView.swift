import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

struct NewBotView: View {
  let room: RoomStore
  let opened: (String) -> Void
  @State private var name = ""
  @State private var instructions = ""
  @State private var selectedTemplateId: String?
  @State private var selectedFocuses: [String] = []
  @State private var focusKey = ""
  @State private var ignoredInference = false
  @State private var liveSuggestion: BotSuggestionDraft?
  @State private var refining = false
  @State private var custom: FaceSpec?
  @State private var editing = false
  @State private var arriving = false
  @State private var createdBotId: String?
  @State private var settingsRoute = SettingsRoute()
  @FocusState private var focus: Field?
  @Environment(\.dismiss) private var dismiss
  #if os(iOS)
  @State private var detent = PresentationDetent.large
  #endif

  private enum Field { case name, instructions }

  private var store: NewBotStore { room.botProfiles.newBot }
  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var busy: Bool { store.creating || arriving }
  private var locked: Bool { busy || createdBotId != nil }
  private var existingNames: [String] { store.value?.existingNames ?? room.bots.map(\.name) }
  private var inferred: InferredBotProfile { BotLibrary.infer(name: trimmed, existingNames: existingNames) }
  private var matchingTemplates: [BotTemplate] {
    BotLibrary.matchingTemplates(for: trimmed, existingNames: existingNames, limit: 3)
  }
  private var activeTemplate: BotTemplate? {
    if let id = selectedTemplateId { return BotLibrary.find(id) }
    if !ignoredInference, let id = inferred.templateId { return BotLibrary.find(id) }
    return nil
  }
  private var activeLive: BotSuggestionDraft? {
    guard activeTemplate == nil, !ignoredInference,
          let live = liveSuggestion, live.forName == trimmed.lowercased() else { return nil }
    return live
  }
  private var activeFocusOptions: [String] {
    guard !ignoredInference else { return [] }
    return activeTemplate?.focusOptions ?? activeLive?.focusOptions ?? inferred.focusOptions
  }
  private var activeInferenceKey: String {
    activeTemplate?.id ?? activeLive.map { "live:\($0.roleSummary)" } ?? "\(inferred.kind):\(inferred.roleSummary)"
  }
  private var effectiveFocuses: [String] {
    guard !ignoredInference else { return [] }
    if focusKey == activeInferenceKey { return selectedFocuses }
    return activeTemplate?.defaultFocuses ?? activeLive?.defaultFocuses ?? inferred.defaultFocuses
  }
  private var seeded: FaceSpec { Self.seeded(trimmed) }
  private var suggestedFace: FaceSpec? {
    guard !ignoredInference,
          let record = activeTemplate?.face ?? inferred.suggestedFace,
          let body = BodyID(rawValue: record.body),
          let color = ColorID(rawValue: record.color) else { return nil }
    return FaceSpec(body: body, color: color, eyes: EyeStyle(rawValue: record.eyes) ?? .pill, eyeScale: record.eyeScale)
  }
  private var face: FaceSpec { custom ?? suggestedFace ?? seeded }

  static func seeded(_ name: String) -> FaceSpec { FaceSeed.face(for: name.isEmpty ? "your first bot" : name.lowercased()) }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          VStack(spacing: 10) {
            FacePreview(spec: face, label: "\(trimmed.isEmpty ? "New bot" : trimmed), preview", cycles: editing)
            Text("Pick a ready-made bot or give it a name.").font(Typography.meta).foregroundStyle(Palette.muted)
          }
          .frame(maxWidth: .infinity)
          nameField
          if trimmed.isEmpty {
            librarySection
          } else {
            inferredSection
          }
          jobField
          if store.value?.canFace == true { faceSection }
          notice
          if let createdId = createdBotId {
            VStack(alignment: .leading, spacing: 8) {
              ProfileProblemText("Created \(trimmed.isEmpty ? "this bot" : trimmed), but couldn’t open it yet.")
              HStack(spacing: 16) {
                Button(arriving ? "Opening…" : "Try opening") { Task { await arrive(createdId) } }
                  .buttonStyle(.plain)
                  .font(Typography.meta.weight(.medium))
                  .foregroundStyle(Palette.primary)
                  .frame(minHeight: 44)
                  .disabled(arriving)
                  .accessibilityIdentifier("newBot.tryOpening")
                Button(Copy.done) { dismiss() }
                  .buttonStyle(.plain)
                  .font(Typography.meta)
                  .foregroundStyle(Palette.muted)
                  .frame(minHeight: 44)
                  .disabled(arriving)
                  .accessibilityIdentifier("newBot.done")
              }
            }
          }
          if let problem = store.problem { ProfileProblemText(problem) }
          if store.unconfirmed || (store.value == nil && store.readError != nil) {
            if store.problem == nil, let error = store.readError { ProfileProblemText(error) }
            Button("Check again") { Task { if let id = await store.open() { await arrive(id) } } }
              .foregroundStyle(Palette.primary).buttonStyle(.plain).frame(minHeight: 44)
              .disabled(store.busy)
              .accessibilityIdentifier("newBot.check")
          }
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24)
      }
      .scrollDismissesKeyboard(.interactively)
      .opensSettings(room, route: settingsRoute)
      .onChange(of: settingsRoute.place) { old, next in
        if old != nil && next == nil {
          Task { if let id = await store.open() { await arrive(id) } }
        }
      }
      .background(Palette.background)
      .navigationTitle("New bot")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(Copy.cancel) { dismiss() }.disabled(busy).accessibilityIdentifier("newBot.cancel")
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(action: create) { ActionLabel(busy ? "Creating…" : "Create") }
            .disabled(locked || !store.canCreate || trimmed.isEmpty)
            .accessibilityIdentifier("newBot.create")
        }
      }
    }
    #if os(iOS)
    .presentationDetents([.medium, .large], selection: $detent)
    .onChange(of: editing) { _, on in if on { detent = .large } }
    #else
    .frame(width: 500, height: editing ? 700 : 580)
    #endif
    .interactiveDismissDisabled(busy)
    .task {
      focus = .name
      if let id = await store.open() { await arrive(id) }
    }
    .task(id: trimmed) {
      let current = trimmed
      liveSuggestion = nil
      guard !current.isEmpty, current.count >= 3, activeTemplate == nil,
            !ignoredInference, inferred.kind == .vague else {
        refining = false
        return
      }
      refining = true
      try? await Task.sleep(for: .milliseconds(350))
      guard !Task.isCancelled else { refining = false; return }
      let suggestion = await store.suggest(name: current)
      guard !Task.isCancelled, current == trimmed else { refining = false; return }
      liveSuggestion = suggestion
      refining = false
    }
  }

  private var nameField: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Name").font(Typography.caption).foregroundStyle(Palette.muted)
      TextField("Name", text: $name, prompt: Text("Travel Planner, FinanceBot, or any name…"))
        .textFieldStyle(.plain)
        .font(Typography.body)
        .autocorrectionDisabled()
        .focused($focus, equals: .name)
        .submitLabel(.go)
        .onSubmit(create)
        .onChange(of: name) { _, next in
          if next.count > 80 { name = String(next.prefix(80)) }
          ignoredInference = false
          if let id = selectedTemplateId, let chosen = BotLibrary.find(id),
             chosen.name.lowercased() != next.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            selectedTemplateId = nil
          }
          if !store.unconfirmed { store.clearProblem() }
        }
        .disabled(locked)
        .modifier(NewBotField())
        .accessibilityIdentifier("newBot.name")
    }
  }

  private var librarySection: some View {
    let available = BotLibrary.available(existingNames: existingNames)
    let ordered = available.recommended + available.alreadyAdded
    let ownedIds = Set(available.alreadyAdded.map(\.id))
    return VStack(alignment: .leading, spacing: 8) {
      Text("READY-MADE BOTS").font(Typography.caption).foregroundStyle(Palette.muted)
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 190), spacing: 8)], spacing: 8) {
        ForEach(ordered) { template in
          Button {
            name = template.name
            selectedTemplateId = template.id
            ignoredInference = false
            focusKey = template.id
            selectedFocuses = template.defaultFocuses
            custom = nil
          } label: {
            VStack(alignment: .leading, spacing: 4) {
              HStack {
                Text(template.name).font(Typography.meta.weight(.semibold)).foregroundStyle(Palette.foreground)
                Spacer()
                if ownedIds.contains(template.id) {
                  Text("Added").font(Typography.caption).foregroundStyle(Palette.muted)
                }
              }
              Text(template.tagline).font(Typography.caption).foregroundStyle(Palette.muted).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
          }
          .buttonStyle(.plain)
          .disabled(locked || store.value?.choice.model == nil)
        }
      }
    }
  }

  @ViewBuilder private var inferredSection: some View {
    if ignoredInference {
      HStack {
        Text("Suggestions ignored. Describe its job below or tell \(trimmed) in chat.")
          .font(Typography.caption).foregroundStyle(Palette.muted)
        Spacer()
        Button("Show ideas") { ignoredInference = false }
          .buttonStyle(.plain).font(Typography.caption.weight(.medium)).foregroundStyle(Palette.primary)
      }
      .padding(12)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
    } else if activeTemplate == nil && activeLive == nil && inferred.kind == .vague {
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text(refining ? "Checking ideas for \(trimmed)…" : "What should \(trimmed) focus on?")
            .font(Typography.meta.weight(.medium)).foregroundStyle(Palette.foreground)
          Spacer()
          Button("Ignore") { ignoredInference = true }
            .buttonStyle(.plain).font(Typography.caption).foregroundStyle(Palette.muted)
        }
        Text("Give \(trimmed) a ready-made role below, write your own, or tell \(trimmed) in chat.")
          .font(Typography.caption).foregroundStyle(Palette.muted)
        if !inferred.uncoveredTemplates.isEmpty {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(inferred.uncoveredTemplates) { template in
                Button {
                  selectedTemplateId = template.id
                  focusKey = template.id
                  selectedFocuses = template.defaultFocuses
                  custom = nil
                } label: {
                  Text(template.name).font(Typography.meta).foregroundStyle(Palette.foreground)
                    .padding(.horizontal, 12).frame(minHeight: 32)
                    .overlay(Capsule().strokeBorder(Palette.border))
                }
                .buttonStyle(.plain)
                .disabled(locked)
              }
            }
          }
        }
      }
      .padding(12)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
    } else {
      let summary = activeTemplate?.roleSummary ?? activeLive?.roleSummary ?? inferred.roleSummary
      let matchAlternatives = matchingTemplates.filter { $0.id != activeTemplate?.id }
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text(summary).font(Typography.meta.weight(.medium)).foregroundStyle(Palette.foreground)
          Spacer()
          Button("Ignore") {
            ignoredInference = true
            selectedTemplateId = nil
          }
          .buttonStyle(.plain).font(Typography.caption).foregroundStyle(Palette.muted)
        }
        ForEach(activeFocusOptions, id: \.self) { option in
          let selected = effectiveFocuses.contains(option)
          Button {
            var next = effectiveFocuses
            if let idx = next.firstIndex(of: option) { next.remove(at: idx) }
            else { next.append(option) }
            focusKey = activeInferenceKey
            selectedFocuses = next
          } label: {
            HStack(spacing: 8) {
              Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(selected ? Palette.primary : Palette.muted)
              Text(option).font(Typography.caption).foregroundStyle(Palette.foreground).multilineTextAlignment(.leading)
              Spacer()
            }
            .padding(.vertical, 4)
          }
          .buttonStyle(.plain)
          .disabled(locked)
        }
        if !matchAlternatives.isEmpty {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              Text("Library:").font(Typography.caption).foregroundStyle(Palette.muted)
              ForEach(matchAlternatives) { template in
                Button {
                  selectedTemplateId = template.id
                  focusKey = template.id
                  selectedFocuses = template.defaultFocuses
                  custom = nil
                } label: {
                  Text(template.name).font(Typography.caption).foregroundStyle(Palette.foreground)
                    .padding(.horizontal, 10).frame(minHeight: 28)
                    .overlay(Capsule().strokeBorder(Palette.border))
                }
                .buttonStyle(.plain)
                .disabled(locked)
              }
            }
          }
        }
      }
      .padding(12)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
    }
  }

  private var jobField: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("What’s it for? \(Text("Optional").fontWeight(.regular))").font(Typography.caption).foregroundStyle(Palette.muted)
      TextField("What’s it for?", text: $instructions, prompt: Text("Describe its remit, preferences, or boundaries…"), axis: .vertical)
        .textFieldStyle(.plain)
        .font(Typography.body)
        .lineLimit(3...8)
        .focused($focus, equals: .instructions)
        .onChange(of: instructions) { _, next in if next.count > 16000 { instructions = String(next.prefix(16000)) } }
        .disabled(locked)
        .modifier(NewBotField())
        .accessibilityIdentifier("newBot.instructions")
    }
  }

  @ViewBuilder private var faceSection: some View {
    if editing {
      VStack(alignment: .leading, spacing: 8) {
        FaceChoices(value: Binding { face } set: { custom = $0 }, seeded: suggestedFace ?? seeded).disabled(locked)
        Button(Copy.done) { editing = false }
          .buttonStyle(.plain).foregroundStyle(Palette.primary).frame(minHeight: 44)
          .accessibilityIdentifier("newBot.faceDone")
      }
      .padding(14)
      .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border))
    } else {
      Button("Change face") { focus = nil; editing = true }
        .buttonStyle(.plain).foregroundStyle(Palette.primary).frame(minHeight: 44)
        .disabled(locked)
        .accessibilityIdentifier("newBot.changeFace")
    }
  }

  @ViewBuilder private var notice: some View {
    if let value = store.value {
      if value.choice.ownModel, let model = value.choice.model {
        Text("It will use \(model.name) with your own key, paid per use.").font(Typography.meta).foregroundStyle(Palette.muted)
      } else if value.choice.model == nil {
        VStack(alignment: .leading, spacing: 6) {
          if !value.choice.defaultGone {
            Text("Connect a model provider first to create your bot.")
              .font(Typography.meta)
              .foregroundStyle(Palette.muted)
            Button("Connect a model in Settings → Models") {
              settingsRoute.place = .models
            }
            .buttonStyle(.plain)
            .foregroundStyle(Palette.primary)
            .accessibilityIdentifier("newBot.connectModel")
          } else if value.workspaceOwner {
            ProfileProblemText("The default model for new bots isn’t available.")
            Button("Choose another in Settings → Models") {
              settingsRoute.place = .models
            }
            .buttonStyle(.plain)
            .foregroundStyle(Palette.primary)
          } else {
            ProfileProblemText("The default model for new bots isn’t available. Ask the workspace owner to choose another, or connect your own model provider.")
            Button("Open Models settings") {
              settingsRoute.place = .models
            }
            .buttonStyle(.plain)
            .foregroundStyle(Palette.primary)
          }
        }
        .font(Typography.meta)
      }
    }
  }

  private func create() {
    guard !locked, store.canCreate, !trimmed.isEmpty else { return }
    Task {
      let templateId = ignoredInference ? nil : activeTemplate?.id
      let focuses = ignoredInference ? nil : effectiveFocuses
      let trimmedInstructions = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
      let effectiveInstructions = !trimmedInstructions.isEmpty
        ? trimmedInstructions
        : (activeLive?.instructions ?? "")
      if case .created(let id) = await store.create(
        name: trimmed, instructions: effectiveInstructions, face: face.record,
        templateId: templateId, focusOptions: focuses, greet: true
      ) { await arrive(id) }
    }
  }

  private func arrive(_ id: String) async {
    arriving = true
    let shown = await room.arrive(id)
    arriving = false
    if shown {
      createdBotId = nil
      dismiss()
      opened(id)
    } else {
      createdBotId = id
    }
  }
}

private struct NewBotField: ViewModifier {
  func body(content: Content) -> some View {
    content
      .padding(.horizontal, 12).padding(.vertical, 10)
      .frame(minHeight: 44)
      .background(Palette.card, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
  }
}
