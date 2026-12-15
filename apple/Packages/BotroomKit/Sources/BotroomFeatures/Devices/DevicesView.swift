import BotroomCore
import BotroomDesign
import SwiftUI

struct DevicesView: View {
  let store: SignedInDevicesStore
  @State private var leaving: SignedInDevice?

  private var page: ServicePage<[SignedInDevice]> { store.page }

  var body: some View {
    Form {
      Section {
        if let devices = store.devices {
          ForEach(devices) { device in
            ServiceWords(title: device.label, help: device.help()).accessibilityIdentifier("settings.devices.\(device.label)")
            if !device.current {
              ServiceActions {
                Button(page.pending == SignedInDevicesStore.signOutKey(device.id) ? "Signing out…" : "Sign out", role: .destructive) { leaving = device }
                  .disabled(!page.canChange || page.pending != nil)
                  .accessibilityLabel("Sign out \(device.label)")
                  .accessibilityIdentifier("settings.devices.signOut.\(device.label)")
              }
              ServiceProblem(message: store.problem(device))
            }
          }
          if let notice = store.notice { Text(notice).font(.footnote).foregroundStyle(Palette.muted).accessibilityIdentifier("settings.devices.notice") }
        } else {
          ServiceLoad(page: page, title: "Devices", failed: "Couldn’t load your devices")
        }
      } footer: {
        Text(SignedInDevicesStore.help)
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Devices")
    .task { await page.watch() }
    .alert(SignedInDevicesStore.signOutTitle(leaving?.label ?? "this device"), isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }), presenting: leaving) { device in
      Button("Keep signed in", role: .cancel) {}
      Button("Sign out", role: .destructive) { Task { await store.signOut(device) } }
    } message: { _ in
      Text(SignedInDevicesStore.signOutBody)
    }
  }
}
