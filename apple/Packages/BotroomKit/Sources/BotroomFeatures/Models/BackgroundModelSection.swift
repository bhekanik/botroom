import BotroomCore
import BotroomDesign
import SwiftUI

struct BackgroundModelSection: View {
  let settings: ModelsStore
  let value: ModelsSnapshot
  let job: BackgroundJob
  let entry: ModelsSnapshot.Background

  private var target: ModelsTarget { .background(job) }
  private var chosen: ModelRef? { settings.selection(target) }
  private var entries: [ModelEntry] {
    value.entries(current: [entry.chosen], includedReason: value.ownSubscription ? nil : "Needs your own ChatGPT sign-in")
  }
  private var isOff: Bool { job == .understanding && entry.chosen == nil }
  private var special: String {
    switch job {
    case .dream: "Automatic"
    case .understanding: "Off"
    }
  }

  var body: some View {
    let entries = entries
    Section {
      SettingsPageLink {
        ModelPicker(title: job.title, entries: entries, special: special, selection: chosen,
                    specialSelected: chosen == nil, canChange: settings.canChange) { ref in
          Task { await settings.set(.background(job, ref)) }
        }
      } label: {
        LabeledContent(job.title, value: label(entries))
      }
      .accessibilityIdentifier("settings.models.\(job.rawValue)")
      ModelsOutcome(target: target, settings: settings)
    } footer: {
      ModelsFootnote(lines: lines(entries))
    }
  }

  private func label(_ entries: [ModelEntry]) -> String {
    guard let chosen else { return special }
    if settings.pending?.target != target, entries.first(where: { $0.id == chosen })?.group == .unavailable { return "Choose a model" }
    return value.name(of: chosen)
  }

  private func lines(_ entries: [ModelEntry]) -> [ModelsFootnote.Line] {
    if isOff { return [.init(text: "Off. Choose a model to have it read each request first; replies then start several seconds later.")] }
    let problem = skipReason(entries).map { ModelsFootnote.Line(text: "\($0).", problem: true) }
    guard let using = entry.using else {
      return [.init(text: "\(job.title) won’t run for you: none of your own models can run it.", problem: true), problem,
              .init(text: "Add your own OpenRouter key or another provider, above.")].compactMap { $0 }
    }
    let first = value.fallback?.sameModel?.enabled == true ? "same model elsewhere, then your fallback list" : "your fallback list"
    return [.init(text: help), problem, .init(text: "Using: \(using)"), .init(text: "If it fails: \(first)")].compactMap { $0 }
  }

  private var help: String {
    switch job {
    case .dream: "Learns from your conversations in the background and writes their recaps."
    case .understanding: "The model you choose reads each request and recent context before your chat model starts, so replies start several seconds later. Its brief is advisory; your words stay authoritative."
    }
  }

  private func skipReason(_ entries: [ModelEntry]) -> String? {
    switch entry.skip {
    case .overallCap: return "Over your overall monthly limit"
    case .cap: return "Over your monthly OpenRouter limit"
    default: break
    }
    if let reason = entries.first(where: { $0.id == entry.chosen })?.disabled { return reason.hasSuffix(".") ? String(reason.dropLast()) : reason }
    switch entry.skip {
    case .noKey: return "Your OpenRouter key isn’t set up"
    case .notOffered: return "This model isn’t offered to you now"
    default: return nil
    }
  }
}
