import BotroomCore
import BotroomDesign
import SwiftUI

struct MessageActionSheets: ViewModifier {
  let context: MessageActionContext?
  @Bindable var desk: MessageActionDesk

  func body(content: Content) -> some View {
    content
      .sheet(item: $desk.editing) { message in
        if let context { EditMessageSheet(message: message, context: context) }
      }
      .sheet(item: $desk.remembering) { message in
        if let context { SaveMemorySheet(message: message, context: context) }
      }
      .sheet(item: $desk.choosingModel) { message in
        if let context { RegenerateModelSheet(message: message, context: context) }
      }
      .sheet(item: $desk.viewing) { selection in
        CardSourceSheet(source: selection.source) { context?.copyHTML(selection.source.html) }
      }
  }
}

struct RegenerateModelSheet: View {
  let message: TranscriptMessage
  let context: MessageActionContext
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ModelPicker(title: "Another model", entries: context.otherModels, selection: nil,
                  canChange: context.composer.replyRetry.canReplace(message)) { ref in
        if let ref { context.regenerate(message, model: ref) }
      } header: {
        Section {} footer: {
          Text("Regenerate this reply on…").font(.footnote.weight(.regular)).foregroundStyle(Palette.muted)
        }
      } note: { EmptyView() }
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(Copy.cancel) { dismiss() } } }
    }
    #if os(macOS)
    .frame(width: 460, height: 520)
    #endif
  }
}
