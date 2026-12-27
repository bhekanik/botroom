#if os(iOS)
import Foundation
import Observation
import SwiftUI

@MainActor @Observable
public final class WatchRecordingInbox {
  public struct Note: Identifiable {
    public let id: UUID
    let startedAt: Date
    let audio: URL
    let remove: @MainActor () throws -> Void

    public init(id: UUID, startedAt: Date, audio: URL, remove: @escaping @MainActor () throws -> Void) {
      self.id = id
      self.startedAt = startedAt
      self.audio = audio
      self.remove = remove
    }
  }

  public var notes: [Note] = []
  public init() {}
}

struct WatchRecordingLink: View {
  @Environment(WatchRecordingInbox.self) private var inbox: WatchRecordingInbox?

  var body: some View {
    if let inbox, !inbox.notes.isEmpty {
      SettingsPageLink {
        WatchRecordings(inbox: inbox)
      } label: {
        SettingsRowLabel(title: "Unsent Watch recordings", systemImage: "waveform", color: .orange)
      }
    }
  }
}

private struct WatchRecordings: View {
  let inbox: WatchRecordingInbox
  @State private var deleting: WatchRecordingInbox.Note?
  @State private var failure: String?

  var body: some View {
    List {
      Text("The original bot is no longer available. Save a copy before deleting a recording from this iPhone.")
      ForEach(inbox.notes) { item in
        VStack(alignment: .leading, spacing: 12) {
          Text(item.startedAt.formatted())
          ShareLink("Save or share recording", item: item.audio)
            .buttonStyle(.borderless)
          Button("Delete recording", role: .destructive) { deleting = item }
            .buttonStyle(.borderless)
        }
      }
    }
    .navigationTitle("Watch recordings")
    .confirmationDialog("Delete this recording from iPhone?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { item in
      Button("Delete", role: .destructive) {
        do {
          try item.remove()
          inbox.notes.removeAll { $0.id == item.id }
        } catch {
          if !FileManager.default.fileExists(atPath: item.audio.path) { inbox.notes.removeAll { $0.id == item.id } }
          failure = error.localizedDescription
        }
      }
    }
    .alert("Couldn’t finish deleting the recording", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
      Button("OK") { failure = nil }
    } message: { Text(failure ?? "") }
  }
}
#endif
