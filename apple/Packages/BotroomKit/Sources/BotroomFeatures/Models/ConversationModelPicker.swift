import BotroomCore
import BotroomDesign
import SwiftUI

struct ConversationModelSheet: ViewModifier {
  let bot: RosterBot
  let room: RoomStore
  var thread: String? = nil
  @Binding var isPresented: Bool
  var onChanged: ((ModelRef?) -> Void)? = nil
  @State private var failure: String?

  func body(content: Content) -> some View {
    content
      .sheet(isPresented: $isPresented) {
        NavigationStack {
          ConversationModelPicker(models: room.models, chatId: thread ?? room.chatIds[bot.id], providers: room.profile.address.url("/?settings=models"), choose: choose)
            .opensSettings(room)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { isPresented = false } } }
        }
        #if os(macOS)
        .frame(width: 460, height: 520)
        #endif
        .task { await room.models.watch() }
      }
      .alert("Couldn’t change the model", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
        Button("OK", role: .cancel) {}
      } message: {
        Text(failure ?? "")
      }
  }

  private func choose(_ ref: ModelRef?) {
    Task {
      let models = room.models
      let known = thread ?? room.chatIds[bot.id]
      let target: String?
      if let thread {
        target = room.canWrite(inThread: thread) ? thread : nil
      } else {
        target = await room.openChat(forBot: bot.id)
      }
      guard let chatId = target else {
        failure = "Could not open this chat. Try again."
        return
      }
      if known == nil { await models.refresh() }
      if await models.set(.chat(id: chatId, botId: bot.id, ref)) {
        onChanged?(ref)
        return
      }
      if let message = models.error(for: .chat(chatId)) { failure = message }
      else if models.value?.chats[chatId]?.override != ref { failure = models.error ?? "The model did not change. Try again." }
    }
  }
}

struct ConversationModelPicker: View {
  let models: ModelsStore
  let chatId: String?
  let providers: URL
  let choose: (ModelRef?) -> Void

  var body: some View {
    if let value = models.value {
      let chat = chatId.flatMap { value.chats[$0] }
      let chosen = chatId.flatMap { models.selection(.chat($0)) }
      ModelPicker(title: "Model for this chat", entries: value.entries(current: [chosen, chat?.effective]), special: "Use bot default",
                  selection: chosen, specialSelected: chosen == nil, canChange: models.canChange, choose: choose) {
        if let chatId, models.undo?.target == .chat(chatId) || models.error(for: .chat(chatId)) != nil {
          Section { ModelsOutcome(target: .chat(chatId), settings: models) }
        }
        if models.errorTarget == nil, let error = models.error { Section { ModelsProblem(message: error, settings: models) } }
      } note: {
        VStack(alignment: .leading, spacing: 4) {
          if value.models.isEmpty {
            ModelsFootnote(lines: [.init(text: "No working subscription login.")])
            Link("Sign in in Settings → Models", destination: providers)
              .font(.footnote.weight(.regular)).foregroundStyle(Palette.primary)
          } else {
            ModelsFootnote(lines: [.init(text: "Only this chat changes. Applies to the next turn.")])
          }
          if let note = chat?.effective.flatMap(value.dataNote(for:)) { ModelsFootnote(lines: [.init(text: note)]) }
        }
      }
    } else {
      Form {
        if let error = models.error { Section { ModelsProblem(message: error, settings: models) } }
        else { Text("Loading models").foregroundStyle(.secondary) }
      }
      .formStyle(.grouped)
      .navigationTitle("Model for this chat")
    }
  }
}
