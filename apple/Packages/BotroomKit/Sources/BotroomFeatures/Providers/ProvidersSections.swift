import BotroomCore
import BotroomDesign
import SwiftUI

struct ProvidersSection: View {
  let room: RoomStore
  @State private var adding = false

  private var services: RoomServices { room.services }

  var body: some View {
    let custom = services.customProviders
    Section {
      SettingsPageLink { ChatGPTSettingsView(services: services) } label: {
        ServiceRow(title: "ChatGPT", tone: services.chatGPT.value?.tone ?? .off, status: services.chatGPT.value?.status ?? words(services.chatGPT.page.pageError, "Checking your connection…"))
      }
      .accessibilityIdentifier("settings.providers.chatgpt")
      SettingsPageLink { OpenRouterSettingsView(room: room) } label: {
        ServiceRow(title: "OpenRouter", tone: services.openRouter.value?.tone ?? .off, status: services.openRouter.value?.status ?? words(services.openRouter.page.pageError, "Checking…"))
      }
      .accessibilityIdentifier("settings.providers.openrouter")
      if custom.value == nil, let error = custom.page.pageError {
        ServiceWords(title: "Couldn’t load your other providers", help: error)
        Button("Try again") { Task { await custom.page.refresh() } }.disabled(custom.page.busy)
      }
      ForEach(custom.value?.providers ?? []) { provider in
        SettingsPageLink { CustomProviderView(services: services, id: provider.id) } label: {
          ServiceRow(title: provider.name, tone: .online, status: provider.status)
        }
        .accessibilityIdentifier("settings.providers.\(provider.id)")
      }
      if custom.value?.canAdd == true {
        Button { adding = true } label: { Label("Add provider", systemImage: "plus") }
          .disabled(!custom.page.canChange)
          .accessibilityIdentifier("settings.providers.add")
          .sheet(isPresented: $adding) { AddProviderSheet(store: custom) }
      }
    } header: {
      Text("Your providers")
    } footer: {
      ModelsFootnote(lines: [.init(text: "Where your bots get their models. Your messages go only to the providers you add here."),
                             .init(text: "Your messages to a bot on an OpenRouter model go to OpenRouter and that model’s provider. A bot on an Ollama or OpenAI-compatible provider sends them only to the address you gave.")])
    }
  }

  private func words(_ error: String?, _ waiting: String) -> String { error ?? waiting }
}

struct PickersSection: View {
  let room: RoomStore

  private var services: RoomServices { room.services }

  var body: some View {
    let subscription = room.models.value?.hasSubscriptionModels == true
    let openRouter = services.openRouter.value?.offersModels == true
    let custom = services.customProviders.value?.mine ?? []
    if subscription || openRouter || !custom.isEmpty {
      Section {
        if subscription, let value = room.models.value {
          SettingsPageLink { SubscriptionPickerView(models: room.models) } label: {
            LabeledContent("ChatGPT", value: count(value.pickerRows + value.olderPickerRows))
          }
          .accessibilityIdentifier("settings.pickers.chatgpt")
        }
        if openRouter, let value = services.openRouter.value {
          SettingsPageLink { OpenRouterPickerView(services: services) } label: {
            LabeledContent("OpenRouter · Pay per use", value: value.loadsModels ? "" : count(value.shownRows + value.moreRows(includeHidden: true)))
          }
          .accessibilityIdentifier("settings.pickers.openrouter")
        }
        ForEach(custom) { provider in
          SettingsPageLink { CustomPickerView(services: services, id: provider.id) } label: {
            LabeledContent(provider.name, value: count(provider.rows))
          }
          .accessibilityIdentifier("settings.pickers.\(provider.id)")
        }
      } header: {
        Text("Models in your pickers")
      } footer: {
        ModelsFootnote(lines: [.init(text: "Bots, chats and the settings below offer these. A bot already on another model keeps it.")])
      }
    }
  }

  private func count(_ rows: [PickerRow]) -> String { "\(rows.filter(\.on).count) of \(rows.count)" }
}
