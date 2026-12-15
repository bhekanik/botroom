import BotroomCore
import BotroomDesign
import SwiftUI

struct ChatGPTSettingsView: View {
  let services: RoomServices
  @State private var browser = BrowserSignIn()
  @State private var entry = SecretEntry()
  @State private var signingOut = false

  private var store: ChatGPTStore { services.chatGPT }
  private var page: ServicePage<ChatGPTSignIn> { store.page }
  private var flow: ChatGPTSignIn.Flow? { store.value?.flow }
  private var idle: Bool { page.canChange && page.pending == nil }

  var body: some View {
    Form {
      if let value = store.value {
        Section {
          ServiceRow(title: "ChatGPT", tone: value.tone, status: value.status).accessibilityIdentifier("settings.chatgpt.status")
          actions(value)
          ServiceOutcome(page: page, keys: [ChatGPTStore.Key.start, ChatGPTStore.Key.cancel, ChatGPTStore.Key.signOut, ChatGPTStore.Key.refresh, ChatGPTStore.Key.respond])
          ServiceProblem(message: value.flow?.error)
        }
        if value.usingHouseholdSignIn, value.flow?.pending != true {
          Section { ServiceHouseholdRow(workspace: services.workspace, what: "ChatGPT sign-in") }
        }
        if let flow = value.flow, flow.pending { steps(flow) }
      } else {
        Section { ServiceLoad(page: page, title: "ChatGPT", failed: "Couldn’t check your connection.") }
      }
      ServicePageProblem(page: page)
    }
    .formStyle(.grouped)
    .navigationTitle("ChatGPT")
    .modifier(SecretVisit(entry: entry))
    .task { await page.watch() }
    .task { await services.tools.workspace.watch() }
    .task(id: flow?.pending == true || flow?.finishing == true) {
      guard flow?.pending == true || flow?.finishing == true else { return }
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(2))
        if !Task.isCancelled { await store.poll() }
      }
    }
    .onChange(of: flow?.pending) { _, pending in if pending != true { browser.close() } }
    .onChange(of: flow?.prompt?.id) { entry.clear() }
    .onDisappear { browser.close() }
    .alert("Sign out of ChatGPT?", isPresented: $signingOut) {
      Button("Stay signed in", role: .cancel) {}
      Button("Sign out", role: .destructive) { Task { await store.signOut() } }
    } message: {
      Text("\(ChatGPTSignIn.signOutEffect) Replies already being written finish. Botroom deletes your saved sign-in; you can sign in again at any time.")
    }
  }

  private func actions(_ value: ChatGPTSignIn) -> some View {
    ServiceActions {
      if let flow = value.flow, flow.pending {
        Button("Cancel sign-in") { browser.close(); Task { await store.cancel(flow) } }
          .disabled(!idle).accessibilityIdentifier("settings.chatgpt.cancel")
      } else {
        if value.connected {
          Button(page.pending == ChatGPTStore.Key.refresh ? "Refreshing…" : "Refresh") { Task { await store.refreshModels() } }
            .disabled(!idle).accessibilityIdentifier("settings.chatgpt.refresh")
        }
        if value.connected || value.expired {
          Button("Sign in again") { Task { await store.start() } }
            .disabled(!idle || value.flow?.finishing == true).accessibilityIdentifier("settings.chatgpt.again")
          Button("Sign out", role: .destructive) { signingOut = true }
            .disabled(!idle || value.flow?.finishing == true).accessibilityIdentifier("settings.chatgpt.signOut")
        } else {
          Button("Sign in with ChatGPT") { Task { await store.start() } }
            .disabled(!idle || value.flow?.finishing == true).accessibilityIdentifier("settings.chatgpt.start")
        }
      }
    }
  }

  @ViewBuilder private func steps(_ flow: ChatGPTSignIn.Flow) -> some View {
    Section {
      VStack(alignment: .leading, spacing: 6) {
        step(1, "Sign in on OpenAI")
        if let link = flow.link {
          ServiceActions {
            Button("Continue on OpenAI") { browser.open(link) { secret in Task { await store.finish(secret, flowId: flow.id) } } }
              .disabled(browser.isOpen)
              .accessibilityIdentifier("settings.chatgpt.continue")
          }
        } else {
          Text("Preparing the sign-in link…").font(.footnote).foregroundStyle(Palette.muted)
        }
      }
      VStack(alignment: .leading, spacing: 2) {
        step(2, "Come back here")
        Text("Botroom finishes on its own once OpenAI says you’re signed in.").font(.footnote).foregroundStyle(Palette.muted)
      }
      .accessibilityElement(children: .combine)
    } header: {
      Text("Sign-in steps")
    }
    if let prompt = flow.prompt {
      Section {
        ServiceKeyField(label: "When Botroom runs on another computer, paste the final callback URL from the address bar. Never paste a password or API key.",
                        entry: entry, field: "callback", placeholder: prompt.placeholder)
          .onSubmit { respond(flow) }
        ServiceActions {
          Button("Finish sign-in") { respond(flow) }
            .disabled(!idle || entry.isBlank("callback")).accessibilityIdentifier("settings.chatgpt.finish")
        }
      } header: {
        Text("Only if it doesn’t finish")
      }
    }
  }

  private func step(_ number: Int, _ title: String) -> some View {
    HStack(spacing: 8) {
      Text("\(number)").font(.caption.weight(.medium)).monospacedDigit().foregroundStyle(Palette.muted)
        .frame(width: 22, height: 22).background(Palette.accent, in: Circle()).accessibilityHidden(true)
      Text(title)
    }
  }

  private func respond(_ flow: ChatGPTSignIn.Flow) {
    guard idle, !entry.isBlank("callback") else { return }
    let secret = entry.take("callback")
    Task { await store.respond(secret, flow: flow) }
  }
}
