import BotroomCore
import BotroomDesign
import SwiftUI

struct RunDetailsSelection: Identifiable {
  let id: String
  var model: String? = nil
}

struct RunDetailsView: View {
  let runId: String
  var model: String? = nil
  let room: RoomStore
  let bot: RosterBot
  @State private var result: RunDetailsRead?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Group {
        switch result {
        case .details(let details):
          List {
            Section(Copy.steps) {
              if details.steps.isEmpty { Text(Copy.noDetails) }
              ForEach(details.steps, id: \.id) { step in
                Label(step.label, systemImage: step.status == "failed" ? "exclamationmark.circle" : step.status == "done" ? "checkmark.circle" : "clock")
              }
            }
            Section(Copy.approvals) {
              if details.approvals.isEmpty { Text(Copy.noDetails) }
              ForEach(details.approvals, id: \.id) { approval in
                Text([approval.verb, approval.what].filter { !$0.isEmpty }.joined(separator: ": "))
              }
            }
            Section(Copy.sources) {
              if details.read.isEmpty { Text(Copy.noDetails) }
              ForEach(details.read, id: \.id) { source in
                VStack(alignment: .leading) {
                  Text(source.title)
                  if let host = source.host { Text(host).font(Typography.caption).foregroundStyle(Palette.muted) }
                }
              }
            }
            Section(Copy.model) { Text(model ?? Copy.modelNotRecorded) }
            Section(Copy.cost) {
              if let cost = details.cost {
                if let amount = cost.amountMicros {
                  Text((Double(amount) / 1_000_000).formatted(.currency(code: "USD").precision(.fractionLength(2...6))))
                } else { Text(cost.local ? Copy.localCost : Copy.usageRecorded) }
              } else { Text(Copy.costNotRecorded) }
            }
          }
          .textSelection(.enabled)
        case .notFound:
          Text(Copy.detailsMissing).padding()
        case .failed, .signedOut:
          VStack(spacing: 12) {
            Text(Copy.detailsFailed)
            Button(Copy.tryAgain) { Task { await read() } }
          }.padding()
        case nil:
          VStack(spacing: 12) {
            RosterFace(bot: bot, size: 28)
            Text(Copy.readingRecord).foregroundStyle(Palette.muted)
          }
        }
      }
      .font(Typography.body)
      .navigationTitle(Copy.howDone)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() } } }
    }
    .frame(minWidth: 320, minHeight: 360)
    #if os(macOS)
    .focusedValue(\.conversationTextSize, nil)
    #endif
    .task(id: runId) { await read() }
  }

  private func read() async {
    guard !runId.isEmpty else { result = .notFound; return }
    let next = await room.details(runId: runId)
    guard !Task.isCancelled else { return }
    result = next
  }
}
