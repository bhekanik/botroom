import BotroomCore
import BotroomDesign
import SwiftUI

struct GroupFailureActions: View {
  let retry: GroupConversation.Retry?
  let room: RoomStore?
  let retries: GroupRetryStore
  let connected: Bool
  @State private var choosing = false

  private var enabled: Bool { connected && retry.map(retries.canRetry) == true }
  private var sending: Bool { retry.map { retries.sending.contains($0.botId) } == true }
  private var reason: String? {
    guard let retry else { return Copy.onlyLatestRetry }
    return retry.canRetry ? nil : "Only the person who sent this can retry it"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { buttons }
        VStack(alignment: .leading, spacing: 8) { buttons }
      }
      .buttonStyle(GroupButtonStyle())
      if let reason { Text(reason).font(Typography.caption).foregroundStyle(Palette.muted) }
      if let retry, let problem = retries.problem(for: retry.runId) {
        Text(problem).font(Typography.meta).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true)
      }
    }
    .sheet(isPresented: $choosing) { if let retry, let room { picker(retry, room) } }
  }

  @ViewBuilder private var buttons: some View {
    Button { if let retry { Task { await retries.retry(retry) } } } label: {
      HStack(spacing: 6) {
        Image(systemName: "arrow.counterclockwise").accessibilityHidden(true)
        Text(sending ? "Retrying…" : "Retry")
      }
    }
    .disabled(!enabled)
    if retry != nil, room != nil {
      Button("Try another model") { choosing = true }
        .disabled(!enabled)
        }
  }

  private func picker(_ retry: GroupConversation.Retry, _ room: RoomStore) -> some View {
    NavigationStack {
      GroupRetryModels(retry: retry, models: room.models, settings: room.profile.address.url("/?settings=models")) { model in
        Task { await retries.retry(retry, model: model) }
      }
      .opensSettings(room)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { choosing = false } } }
    }
    #if os(macOS)
    .frame(width: 460, height: 520)
    #endif
    .task { await room.models.watch() }
  }
}

private struct GroupRetryModels: View {
  let retry: GroupConversation.Retry
  let models: ModelsStore
  let settings: URL
  let choose: (ModelRef) -> Void

  var body: some View {
    if let value = models.value {
      let failed = Set(retry.failedModels.map { ModelRef(provider: $0.provider, model: $0.id) })
      let entries = value.otherEntries(than: nil).filter { $0.disabled == nil && !failed.contains($0.id) }
      if entries.isEmpty {
        ContentUnavailableView {
          Text("No other model can run right now.")
        } actions: {
          Link("Add one in Settings → Models", destination: settings)
        }
      } else {
        ModelPicker(title: "Try another model", entries: entries, selection: nil, canChange: true) { ref in
          if let ref { choose(ref) }
        } header: {
          Section {} footer: { Text("Run this reply on…").font(.footnote.weight(.regular)).foregroundStyle(Palette.muted) }
        } note: { EmptyView() }
      }
    } else {
      Form {
        if let error = models.error { Section { ModelsProblem(message: error, settings: models) } }
        else { Text("Loading models").foregroundStyle(.secondary) }
      }
      .formStyle(.grouped).navigationTitle("Try another model")
    }
  }
}
