import BotroomCore
import BotroomDesign
import SwiftUI

struct ServiceKeyField: View {
  let label: String
  let entry: SecretEntry
  var field = "key"
  var placeholder = ""
  var hint: String?
  var multiline = false

  private var value: Binding<String> { Binding(get: { entry[field] }, set: { entry[field] = $0 }) }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label).font(.footnote).foregroundStyle(Palette.muted)
      Group {
        if multiline {
          TextField("", text: value, prompt: Text(placeholder).foregroundStyle(Palette.muted.opacity(0.55)), axis: .vertical)
            .lineLimit(3...6).font(.footnote.monospaced())
        } else {
          SecureField("", text: value, prompt: Text(placeholder).foregroundStyle(Palette.muted.opacity(0.55)))
        }
      }
      .labelsHidden()
      .textFieldStyle(.plain)
      .modifier(ServiceFieldInput())
      .privacySensitive()
      .accessibilityLabel(label)
      .accessibilityIdentifier("settings.service.\(field)")
      if let hint { Text(hint).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    }
  }
}

struct ServiceTextField: View {
  let label: String
  @Binding var text: String
  var placeholder = ""
  var hint: String?
  var limit = 500
  var mono = false
  var id = ""
  var phone = false
  var autofillPhone = true

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label).font(.footnote).foregroundStyle(Palette.muted)
      TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(Palette.muted.opacity(0.55)))
        .labelsHidden()
        .textFieldStyle(.plain)
        .font(mono ? .callout.monospaced() : .body)
        .modifier(ServiceFieldInput())
        #if os(iOS)
        .keyboardType(phone ? .phonePad : .default)
        .textContentType(phone && autofillPhone ? .telephoneNumber : nil)
        #endif
        .accessibilityLabel(label)
        .accessibilityIdentifier("settings.service.\(id)")
        .onChange(of: text) { _, next in
          let fitted = ReplyText.prefix(next, limit)
          if fitted != next { text = fitted }
        }
      if let hint { Text(hint).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    }
  }
}

struct ServiceFieldInput: ViewModifier {
  func body(content: Content) -> some View {
    content
      .autocorrectionDisabled()
      #if os(iOS)
      .textInputAutocapitalization(.never)
      #endif
      .padding(.horizontal, 10)
      .frame(minHeight: 36)
      .background(Palette.background, in: RoundedRectangle(cornerRadius: 8))
      .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.input.opacity(0.6)) }
  }
}

struct ServiceKeyForm: View {
  struct Guide {
    var steps: [String] = []
    var cost: String?
    var link: URL?
    var linkLabel = "Get a key"
  }

  let label: String
  var placeholder = ""
  let entry: SecretEntry
  let saving: Bool
  var save = "Check and save"
  var saveBusy = "Checking…"
  let canSave: Bool
  var problem: String?
  var detail: String?
  var guide: Guide?
  var multiline = false
  let submit: (SecretText) -> Void
  var cancel: (() -> Void)?

  var body: some View {
    ServiceKeyField(label: label, entry: entry, placeholder: placeholder, multiline: multiline)
      .disabled(saving)
      .onSubmit(send)
    ServiceActions {
      Button(saving ? saveBusy : save, action: send)
        .disabled(saving || !canSave || entry.isBlank("key"))
        .accessibilityIdentifier("settings.service.save")
      if let cancel {
        Button(Copy.cancel) { entry.clear(); cancel() }.disabled(saving).accessibilityIdentifier("settings.service.cancel")
      }
    }
    ServiceProblem(message: problem)
    if let detail { Text(detail).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    if let guide {
      ServiceSteps(steps: guide.steps, cost: guide.cost)
      if let link = guide.link { ServiceLinkRow(label: guide.linkLabel, url: link) }
    }
  }

  private func send() {
    guard !saving, canSave, !entry.isBlank("key") else { return }
    submit(entry.take("key"))
  }
}
