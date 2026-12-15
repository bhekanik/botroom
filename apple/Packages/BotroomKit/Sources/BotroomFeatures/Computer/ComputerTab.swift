import BotroomCore
import BotroomDesign
import SwiftUI

enum ComputerSheet: Identifiable {
  case run
  case clean
  case details
  case cancel(ComputerJob)
  case takeOver(CloudJob)
  case release(CloudJob)
  case control(ComputerControl, CloudJob)
  case live(RosterBot)

  var isLive: Bool { if case .live = self { true } else { false } }

  var id: String {
    switch self {
    case .run: "run"
    case .clean: "clean"
    case .details: "details"
    case .cancel(let job): "cancel-\(job.id)"
    case .takeOver(let job): "takeOver-\(job.id)"
    case .release(let job): "release-\(job.id)"
    case .control(let control, let job): "\(control.rawValue)-\(job.id)"
    case .live(let bot): "live-\(bot.id)"
    }
  }
}

struct ComputerTab: View {
  let bot: RosterBot
  let name: String
  let store: BotComputerStore
  let address: BotroomAddress
  @Binding var sheet: ComputerSheet?

  var body: some View {
    if let value = store.value {
      if let problem = store.readError, !store.fresh { Section { ProfileFailure(words: problem) { Task { await store.refresh() } } } }
      if value.idle { idle }
      ForEach(value.active) { job in
        Section { ActiveJobRow(job: job, value: value, store: store) { sheet = .cancel(job) } }
      }
      if let cloud = value.cloud {
        if value.chatId != nil {
          CloudSection(bot: bot, name: name, cloud: cloud, store: store, sheet: $sheet)
        } else {
          Section { ProfileEmpty(words: "Talk to \(name) first to use its cloud computer.", identifier: "computer.cloud.noChat") }
        }
      }
      if value.cloud != nil, value.mine {
        Section {
          Button { sheet = .details } label: { ProfileRow(label: "Computer details") { ProfileChevron() } }
            .buttonStyle(.plain)
            .accessibilityIdentifier("computer.details")
        }
      }
      Section {
        Button { sheet = .run } label: { row("Run on a computer…") }.buttonStyle(.plain).accessibilityIdentifier("computer.run")
        if value.chatId != nil {
          Button { sheet = .clean } label: { row("Start a clean session…") }.buttonStyle(.plain).accessibilityIdentifier("computer.clean")
        } else {
          ProfileEmpty(words: "Talk to \(name) first to start a clean session.", identifier: "computer.noChat")
        }
      }
      if !store.steps.isEmpty {
        Section("Recent actions") { ForEach(store.steps) { StepRow(step: $0) } }
      }
      if !value.recent.isEmpty {
        Section("Recent jobs") { ForEach(value.recent) { RecentJobRow(job: $0, detail: value.detail(of: $0), store: store, address: address) } }
      }
    } else if let problem = store.readError {
      Section { ProfileFailure(words: problem) { Task { await store.refresh() } } }
    } else {
      Section { Text("Reading \(name)’s computer…").font(Typography.meta).foregroundStyle(Palette.muted) }
    }
  }

  private var idle: some View {
    Section {
      VStack(spacing: 8) {
        Image(systemName: "desktopcomputer").font(.system(size: 24, weight: .light)).foregroundStyle(Palette.muted).accessibilityHidden(true)
        Text("\(name) isn’t using a computer").font(Typography.body).accessibilityIdentifier("computer.idle")
        Text("Pair a computer or set up cloud computers in [Settings → Computers](\(address.url("/?settings=computers").absoluteString)).").font(Typography.meta)
          .foregroundStyle(Palette.muted).tint(Palette.primary)
      }
      .multilineTextAlignment(.center)
      .frame(maxWidth: .infinity)
      .padding(.vertical, 12)
    }
  }

  private func row(_ words: String) -> some View {
    Text(words).font(Typography.body).foregroundStyle(Palette.foreground).frame(maxWidth: .infinity, minHeight: 28, alignment: .leading).contentShape(Rectangle())
  }
}

private struct ActiveJobRow: View {
  let job: ComputerJob
  let value: ComputerSnapshot
  let store: BotComputerStore
  let cancel: () -> Void
  @State private var showsLog = false

  var body: some View {
    let events = store.events[job.id] ?? []
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        VStack(alignment: .leading, spacing: 2) {
          Text(job.label).font(Typography.body.weight(.medium)).foregroundStyle(Palette.foreground)
          Text(job.place(value.computers)).font(Typography.meta).foregroundStyle(Palette.muted)
        }
        .fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        ProfileAction("Cancel", color: Palette.destructive, identifier: "job.cancel.\(job.id)", run: cancel).disabled(store.work != nil)
      }
      if let words = job.explanation { Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
      Text(events.last?.line ?? "Waiting for progress…").font(Typography.meta).foregroundStyle(Palette.foreground).lineLimit(2)
        .accessibilityIdentifier("job.progress.\(job.id)")
      if let problem = store.eventProblems[job.id] { ProfileFailure(words: problem) }
      if !events.isEmpty { DisclosedText(summary: "Progress log", text: events.map(\.log).joined(separator: "\n"), open: $showsLog) }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("job.\(job.id)")
  }
}

private struct RecentJobRow: View {
  let job: ComputerJob
  let detail: String
  let store: BotComputerStore
  let address: BotroomAddress
  @State private var open = false
  @State private var showsLog = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { open.toggle() } label: {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.muted)
            .rotationEffect(.degrees(open ? 90 : 0)).frame(width: 11).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 2) {
            Text(job.label).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(open ? nil : 1)
            if !detail.isEmpty { Text(detail).font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(open ? nil : 1) }
            Text([job.statusWords, LibraryFile.age(job.created)].filter { !$0.isEmpty }.joined(separator: " · ")).font(Typography.caption)
              .foregroundStyle(job.failed ? Palette.destructive : Palette.muted)
          }
          .multilineTextAlignment(.leading)
          Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityValue(open ? "Expanded" : "Collapsed")
      .accessibilityIdentifier("job.recent.\(job.id)")
      if open { more.padding(.top, 8).padding(.leading, 21) }
    }
    .task(id: open) { if open { await store.loadEvents(job.id) } }
  }

  @ViewBuilder private var more: some View {
    let events = store.events[job.id] ?? []
    VStack(alignment: .leading, spacing: 8) {
      if let missing = job.missingWords {
        Text(missing).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        WebLink(words: "Set up a computer", url: address.url("/?settings=computers"), leavesApp: false)
      } else if let ending = job.ending {
        EndingNote(ending: ending, address: address)
      } else if !job.reason.isEmpty {
        Text(job.reason).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      if job.missing == nil {
        if let output = job.output { OutputBox(text: output) }
        else { Text("No output.").font(Typography.meta).foregroundStyle(Palette.muted) }
      }
      if job.wasCut { Text("Output or progress was cut at its safety limit.").font(Typography.caption).foregroundStyle(Palette.muted) }
      if let problem = store.eventProblems[job.id] { ProfileFailure(words: problem) }
      else if !events.isEmpty { DisclosedText(summary: "Progress log", text: events.map(\.log).joined(separator: "\n"), open: $showsLog) }
    }
  }
}

struct OutputBox: View {
  let text: String

  var body: some View {
    ScrollView {
      Text(text).font(Typography.mono).foregroundStyle(Palette.foreground).textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading).padding(10)
    }
    .frame(maxHeight: 224)
    .fixedSize(horizontal: false, vertical: true)
    .background(Palette.accent.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
    .accessibilityIdentifier("computer.output")
  }
}

private struct StepRow: View {
  let step: ComputerStep

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      VStack(alignment: .leading, spacing: 2) {
        Text(step.words).font(Typography.body).foregroundStyle(Palette.foreground).lineLimit(2)
        if let detail = step.detail { Text(detail).font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(1).truncationMode(.middle) }
        if let ending = step.ending { Text(ending).font(Typography.caption).foregroundStyle(step.bad ? Palette.destructive : Palette.muted) }
      }
      Spacer(minLength: 4)
      Text(LibraryFile.age(step.at)).font(Typography.caption).monospacedDigit().foregroundStyle(Palette.muted)
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("computer.step.\(step.id)")
  }
}
