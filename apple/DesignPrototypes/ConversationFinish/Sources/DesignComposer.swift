import BotroomDesign
import SwiftUI

struct DesignComposer: View {
  let botName: String
  @Binding var draft: String
  @Binding var quote: String?
  var focused: FocusState<Bool>.Binding
  let send: () -> Void
  private let modelName = PreviewOptions.value("--model-override")
  @State private var explainingModel = false
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceTransparency) private var opaque
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(spacing: 0) {
      if let modelName {
        HStack {
          Button { explainingModel = true } label: {
            HStack(spacing: 6) {
              Text(modelName).lineLimit(1).truncationMode(.middle)
              Image(systemName: "info.circle").accessibilityHidden(true)
            }
            .font(DesignType.caption).foregroundStyle(Palette.muted)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Palette.accent, in: Capsule())
            .frame(minHeight: 44)
            .contentShape(Capsule())
          }
          .accessibilityLabel("\(modelName), model for this conversation")
          .accessibilityIdentifier("design.modelOverride")
          .popover(isPresented: $explainingModel) {
            let explanation = Text("This conversation uses \(modelName). Change it in the web app.")
              .font(DesignType.body).fixedSize(horizontal: false, vertical: true)
            ViewThatFits(in: .vertical) {
              explanation.padding(20)
              ScrollView { explanation.padding(20) }.scrollBounceBehavior(.basedOnSize)
            }
              .frame(idealWidth: 280, maxWidth: 320)
              .dynamicTypeSize(typeSize)
              .presentationCompactAdaptation(.popover)
          }
          Spacer(minLength: 0)
        }
        .padding(.horizontal, 12).padding(.top, 4)
      }
      if let quote {
        HStack(alignment: .top, spacing: 10) {
          RoundedRectangle(cornerRadius: 1).fill(Palette.muted.opacity(0.5)).frame(width: 2)
          VStack(alignment: .leading, spacing: 4) {
            Text("Replying to \(botName)").font(DesignType.caption.weight(.medium))
            Text(quote).font(DesignType.preview).foregroundStyle(Palette.muted).lineLimit(2)
          }
          Spacer(minLength: 4)
          Button { self.quote = nil; focused.wrappedValue = true } label: {
            Image(systemName: "xmark").font(.system(size: 12, weight: .medium)).frame(width: 44, height: 44)
          }
          .accessibilityLabel("Cancel reply")
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.leading, 18).padding(.trailing, 6).padding(.top, 14).padding(.bottom, 4)
      }
      HStack(alignment: .bottom, spacing: 10) {
        TextField("Message \(botName)", text: $draft,
                  prompt: Text("Message \(botName)").foregroundStyle(Palette.muted), axis: .vertical)
          .textFieldStyle(.plain).font(DesignType.body).lineLimit(1...6)
          .foregroundStyle(Palette.foreground)
          .focused(focused).padding(.vertical, 10).padding(.leading, 12)
          .accessibilityIdentifier("design.composer")
        Button(action: send) {
          Image(systemName: "arrow.up").font(.system(size: 17, weight: .semibold))
            .foregroundStyle(draft.isEmpty ? Palette.muted.opacity(0.45) : Palette.background)
            .frame(width: 36, height: 36)
            .background(draft.isEmpty ? Palette.accent : Palette.foreground, in: Circle())
            .frame(width: 44, height: 44)
        }
        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityLabel("Send")
      }
      .padding(.horizontal, 6).padding(.vertical, 4)
    }
    .background {
      #if os(macOS)
      RoundedRectangle(cornerRadius: 27).fill(Palette.card)
      #else
      if opaque { RoundedRectangle(cornerRadius: 27).fill(Palette.card) }
      else { RoundedRectangle(cornerRadius: 27).fill(.regularMaterial) }
      #endif
    }
    .overlay(RoundedRectangle(cornerRadius: 27).strokeBorder(Palette.border.opacity(0.55), lineWidth: 0.5))
    .shadow(color: .black.opacity(scheme == .dark ? 0 : 0.035), radius: 12, y: 3)
    .buttonStyle(.plain)
  }
}
