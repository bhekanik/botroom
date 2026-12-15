import BotroomCore
import BotroomDesign
import SwiftUI

struct DreamSection: View {
  let botId: String
  let room: RoomStore
  let store: BotDreamStore
  let close: () -> Void
  @State private var undoing: DreamJob?
  @State private var showsRaw = false

  private var idle: Bool { store.pending == nil }

  var body: some View {
    Section {
      if let value = store.value {
        if value.chatId == nil {
          ProfileRow(label: "Dream now", help: "Talk to this bot first to dream over this conversation") {
            if value.canStartChats {
              ProfileAction(store.pending == .open ? "Opening…" : "Open conversation", identifier: "dream.open") { Task { await store.openConversation() } }
                .disabled(!idle)
            }
          }
        }
        if let conversation = value.conversation { exclusion(conversation) }
        if value.chatId != nil {
          if let job = value.running { running(job) } else if value.showsDreamNow { dreamNow }
        }
        if let job = value.lastReport { LastDreamReport(job: job, zone: value.workspaceZone, address: room.profile.address, openable: openable(job), close: close,
                                                         canUndo: idle, showsRaw: $showsRaw) { undoing = job }
          .sheet(item: $undoing) { job in
            ConfirmSheet(title: "Undo the \(job.notes) from this dream?",
                         message: "Notes it changed go back to how they were, and notes it added are removed. Dreaming carries on from where it stopped reading.",
                         confirm: "Undo this dream", retry: Copy.tryAgain, destructive: false) { await store.undo(job) }
          }
        }
        if let problem = store.problem { ProfileFailure(words: problem, identifier: "dream.problem") }
      } else if let problem = store.readError {
        ProfileFailure(words: problem, identifier: "dream.problem") { Task { await store.refresh() } }
      } else {
        Text("Reading dreaming…").font(Typography.meta).foregroundStyle(Palette.muted)
      }
    } header: {
      Text("Dreaming")
    } footer: {
      Text("Nightly dreaming schedule lives in [Settings → General](\(room.profile.address.url("/?settings=general").absoluteString)).")
        .font(Typography.meta).foregroundStyle(Palette.muted).tint(Palette.primary)
    }
    .task(id: botId) { await store.watch() }
  }

  private func openable(_ job: DreamJob) -> [DreamSourceLink] {
    job.sources.enumerated().compactMap { index, chat in chat == room.chatIds[botId] ? DreamSourceLink(number: index + 1, chatId: chat) : nil }
  }

  @ViewBuilder private func exclusion(_ conversation: DreamConversation) -> some View {
    let label = store.pending == .exclusion ? (conversation.excluded ? "Including…" : "Excluding…") : conversation.action
    let action = Button { Task { await store.setExcluded(!conversation.excluded) } } label: {
      Text(label).font(Typography.meta).foregroundStyle(Palette.primary)
        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        .frame(minHeight: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(!idle)
    .accessibilityIdentifier("dream.exclusion")
    #if os(macOS)
    VStack(alignment: .leading, spacing: 0) {
      ProfileRow(label: "This conversation", help: conversation.help)
      action
    }
    #else
    ProfileRow(label: "This conversation", help: conversation.help) { action }
    #endif
  }

  private func running(_ job: DreamJob) -> some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      ProfileRow(label: "Dreaming…", help: [job.progress, job.elapsed(now: context.date), job.reason].compactMap { $0 }.joined(separator: " · ")) {
        ProfileAction(store.pending == .stop ? "Stopping…" : "Stop", identifier: "dream.stop") { Task { await store.stop(job) } }
          .disabled(!idle)
      }
      .monospacedDigit()
    }
    .accessibilityIdentifier("dream.running")
  }

  private var dreamNow: some View {
    ProfileRow(label: "Dream now", help: "One private pass over new conversation entries") {
      ProfileAction(store.pending == .start ? "Starting…" : "Start", identifier: "dream.start") { Task { await store.start() } }
        .disabled(!idle)
    }
  }
}

private struct DreamSourceLink: Hashable { let number: Int; let chatId: String }

private struct LastDreamReport: View {
  let job: DreamJob
  let zone: String
  let address: BotroomAddress
  let openable: [DreamSourceLink]
  let close: () -> Void
  let canUndo: Bool
  @Binding var showsRaw: Bool
  let undo: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ProfileRow(label: "Last dream", help: job.help(zone: zone)).accessibilityIdentifier("dream.last")
      VStack(alignment: .leading, spacing: 6) {
        ForEach(Array(job.summary.enumerated()), id: \.offset) { _, line in
          Text(line).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
        if job.rollback?.undoneAt != nil {
          Text(job.undoneWords).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityIdentifier("dream.report")
      if job.modelUnavailable {
        Link(destination: SettingsPlace.models.url(address)) { Text("Open Models").font(Typography.meta).foregroundStyle(Palette.primary).frame(minHeight: CardLayout.isPhone ? 44 : 28) }
          .buttonStyle(.plain)
          .accessibilityIdentifier("dream.models")
      }
      ForEach(openable, id: \.chatId) { source in
        ProfileAction("Open source chat \(source.number)", identifier: "dream.source.\(source.number)", run: close)
      }
      if job.rollback?.available == true {
        ProfileAction("Undo this dream", identifier: "dream.undo", run: undo).disabled(!canUndo)
      }
      DisclosedText(summary: "Technical details", text: job.raw, open: $showsRaw)
    }
    .padding(.vertical, 2)
  }
}
