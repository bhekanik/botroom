import BotroomCore
import BotroomDesign
import SwiftUI

struct HeartbeatRunsSection: View {
  let store: BotHeartbeatStore

  var body: some View {
    if let snapshot = store.value {
      Section("Daily plans") {
        if snapshot.runs.isEmpty {
          ProfileRow(label: "No daily plans yet", help: "Quiet checks, background prep, and daily plans appear here.")
            .accessibilityIdentifier("heartbeats.empty")
        } else {
          ForEach(snapshot.runs.prefix(10)) { run in
            VStack(alignment: .leading, spacing: 4) {
              HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(run.title).font(Typography.body).foregroundStyle(Palette.foreground)
                Spacer(minLength: 8)
                Text(HeartbeatSection.ago(run.created)).font(Typography.caption).foregroundStyle(Palette.muted)
              }
              Text(run.detail).font(Typography.meta).foregroundStyle(run.failed ? Palette.destructive : Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 2)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("heartbeats.run.\(run.id)")
          }
        }
      }
    } else if let problem = store.readError {
      Section("Daily plans") {
        ProfileFailure(words: problem, identifier: "heartbeats.problem") { Task { await store.refresh() } }
      }
    }
  }
}
