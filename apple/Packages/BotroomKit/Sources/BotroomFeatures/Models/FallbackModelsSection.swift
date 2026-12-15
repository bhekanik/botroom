import BotroomCore
import BotroomDesign
import SwiftUI

struct FallbackModelsSection: View {
  let settings: ModelsStore
  let value: ModelsSnapshot
  let fallback: ModelsSnapshot.Fallback
  let doctor: URL?

  #if os(macOS)
  private static let menuHeight: CGFloat = 28
  #else
  private static let menuHeight: CGFloat = 44
  #endif

  private var models: [ModelsSnapshot.FallbackModel] { settings.fallbackModels }

  var body: some View {
    let models = models
    let entries = value.entries(excluding: Set(models.map(\.id)))
    let full = models.count >= fallback.limit
    let addable = entries.contains { $0.disabled == nil }
    Section {
      if fallback.sameModel != nil {
        Toggle(isOn: Binding(get: { settings.triesSameModel }, set: { on in Task { await settings.set(.sameModel(on)) } })) {
          Text("Try the same model through my other providers first")
          Text("Your subscription first, then your OpenRouter key. OpenRouter charges its price for that model, within your monthly limit.")
            .font(.footnote).foregroundStyle(Palette.muted)
        }
        .disabled(!settings.canChange)
        .accessibilityIdentifier("settings.models.sameModel")
        ModelsOutcome(target: .sameModel, settings: settings)
      }
    } header: {
      Text("If a model fails")
    } footer: {
      ModelsFootnote(lines: [.init(text: "Botroom tries these, in order, and the same model through your other providers if that is on.")])
    }
    Section {
      if models.isEmpty {
        VStack(alignment: .leading, spacing: 2) {
          Text("Nothing to try next")
          Text("A reply fails when its model does. Add models to try instead, in order.").font(.footnote).foregroundStyle(.secondary)
        }
      }
      ForEach(Array(models.enumerated()), id: \.element.id) { index, model in row(model, at: index) }
      if full || !addable {
        LabeledContent(full ? "Up to \(fallback.limit) models" : "Add a model", value: full ? "List is full" : "No other models")
          .foregroundStyle(.secondary)
          .accessibilityIdentifier("settings.models.addFallback")
      } else {
        SettingsPageLink("Add a model") {
          ModelPicker(title: "Add a fallback model", entries: entries, selection: nil, canChange: settings.canChange) { ref in
            guard let ref else { return }
            save(models.map(\.id) + [ref], "\(value.name(of: ref)) added")
          }
        }
        .accessibilityIdentifier("settings.models.addFallback")
      }
      ModelsOutcome(target: .fallback, settings: settings)
    } footer: {
      VStack(alignment: .leading, spacing: 4) {
        ModelsFootnote(lines: [.init(text: explanation)])
        if let doctor {
          ModelsFootnote(lines: [.init(text: "Botroom’s doctor retries failed replies automatically.")])
          Link("Open doctor", destination: doctor).font(.footnote.weight(.regular)).foregroundStyle(Palette.primary)
        }
      }
    }
  }

  private func row(_ model: ModelsSnapshot.FallbackModel, at index: Int) -> some View {
    HStack {
      Text("\(index + 1)").monospacedDigit().foregroundStyle(.secondary).frame(minWidth: 18, alignment: .leading)
      VStack(alignment: .leading, spacing: 2) {
        Text(model.name)
        Group {
          if !model.available { Text("Not available to you right now; it’s skipped.").foregroundStyle(Palette.destructive) }
          else { Text(model.payPerUse ? "Pay per use, from your own key" : "Your subscription").foregroundStyle(.secondary) }
        }
        .font(.footnote)
      }
      Spacer()
      Menu {
        Button("Move up", systemImage: "arrow.up") { move(index, by: -1) }.disabled(index == 0)
        Button("Move down", systemImage: "arrow.down") { move(index, by: 1) }.disabled(index == models.count - 1)
        Button("Remove", systemImage: "minus.circle", role: .destructive) {
          save(models.map(\.id).filter { $0 != model.id }, "\(model.name) removed")
        }
      } label: {
        Image(systemName: "ellipsis").frame(width: 44, height: Self.menuHeight).contentShape(Rectangle())
      }
      .menuStyle(.button)
      .buttonStyle(.plain)
      .menuIndicator(.hidden)
      .disabled(!settings.canChange)
      .accessibilityLabel("Change \(model.name)")
      .accessibilityIdentifier("settings.models.fallback.\(index)")
    }
  }

  private func move(_ index: Int, by offset: Int) {
    var next = models.map(\.id)
    next.swapAt(index, index + offset)
    save(next, "Fallback order changed")
  }

  private func save(_ refs: [ModelRef], _ words: String) { Task { await settings.set(.fallback(refs, words: words)) } }

  private var explanation: String {
    let route = fallback.sameModel?.enabled == true ? "tries that model through your other providers, then " : ""
    return "When a reply fails because a model is out of credits, rate limited, unavailable or not in your plan, Botroom \(route)tries the next model here, up to \(fallback.maxAttempts) models per reply. Pay-per-use models spend from your own keys and stop at your monthly limit. Only your requests use this list."
  }
}
