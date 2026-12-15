import BotroomCore
import BotroomDesign
import SwiftUI

struct AdvancedSettingsView: View {
  let room: RoomStore
  @State private var makingToken = false
  @State private var revokingToken: AccessToken?

  private var services: RoomServices { room.services }
  private var activity: ServicePage<AdvancedSnapshot> { services.activity }

  var body: some View {
    Form {
      Section {
        if let value = activity.value {
          if value.activity.isEmpty { ServiceWords(title: "Nothing yet", help: "Tool calls and hand-offs between bots appear here.") }
          if !value.activity.isEmpty {
            SettingsPageLink("Activity") { ActivityLogView(page: activity) }.accessibilityIdentifier("settings.advanced.activity")
          }
        } else {
          ServiceLoad(page: activity, title: "Activity", failed: "Couldn’t load the activity.")
        }
      }
      if let numbers = services.approvalNumbers.value {
        Section {
          if numbers.rows.isEmpty { Text(ApprovalNumbers.empty).foregroundStyle(Palette.muted) }
          ForEach(numbers.rows) { ServiceWords(title: $0.label, help: $0.help) }
          ForEach(numbers.notes, id: \.self) { Text($0).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
        } header: {
          Text("Approval numbers · Last \(numbers.days) days")
        }
      } else {
        Section("Approval numbers") {
          ServiceLoad(page: services.approvalNumbers, title: "Approval numbers", failed: "Couldn’t load approval numbers.")
        }
      }
      ServicePageProblem(page: services.approvalNumbers)
      AccessTokensSection(room: room, isRevoking: revokingToken != nil, make: { makingToken = true }, revoke: { revokingToken = $0 })
      Section("Diagnostics") {
        LabeledContent { Text(connected).foregroundStyle(Palette.muted) } label: { ServiceWords(title: "Live updates", help: live) }
      }
      ServicePageProblem(page: activity)
      ServicePageProblem(page: services.tokens.page)
    }
    .formStyle(.grouped)
    .navigationTitle("Advanced")
    .task { await activity.watch() }
    .task { await services.approvalNumbers.watch() }
    .task { await services.tokens.page.watch() }
    .sheet(isPresented: $makingToken) { NewTokenSheet(room: room) }
    .sheet(item: $revokingToken) { token in
      ConfirmSheet(title: "Revoke \(token.name)?",
                   message: "Any script or app using this token will lose access immediately.",
                   confirm: "Revoke token", cancel: "Keep token") {
        let store = services.tokens
        let ok = await store.revoke(token)
        if ok { return .done }
        if store.page.isSignedOut { return .dropped }
        return .refused(store.revokeProblem(token) ?? store.page.pageError ?? "Couldn’t complete this right now. Try again.")
      }
    }
  }

  private var live: String {
    switch room.connection {
    case .live: "Live updates connected"
    case .updating: "Updating live state"
    case .reconnecting: "Reconnecting to live updates"
    case .offline, .unreachable: "Reconnecting to live updates"
    }
  }

  private var connected: String {
    switch room.connection {
    case .live: "Connected"
    case .updating: "Updating"
    case .reconnecting: "Having trouble"
    case .offline, .unreachable: "Can’t reach Botroom"
    }
  }
}

struct ActivityLogView: View {
  let page: ServicePage<AdvancedSnapshot>
  @State private var showsLog = false

  var body: some View {
    Form {
      if let value = page.value {
        Section {
          ForEach(value.activity) { row in
            VStack(alignment: .leading, spacing: 2) {
              Text(row.words).fixedSize(horizontal: false, vertical: true)
              Text(row.when).font(.footnote).monospacedDigit().foregroundStyle(Palette.muted)
            }
            .accessibilityElement(children: .combine)
          }
        }
        Section { DisclosedText(summary: "Details", text: value.log, open: $showsLog) }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Activity")
    .task { await page.watch() }
  }
}
