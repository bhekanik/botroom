import BotroomCore
import BotroomDesign
import SwiftUI

struct ServiceDot: View {
  let tone: ServiceTone
  @ScaledMetric(relativeTo: .body) private var size: CGFloat = 8

  var body: some View {
    Circle()
      .fill(tone == .online ? Palette.foreground : tone == .attention ? Palette.rosterInput : .clear)
      .overlay { Circle().strokeBorder(tone == .off ? Palette.input : .clear, lineWidth: 1.5) }
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}

struct ServiceRow: View {
  let title: String
  let tone: ServiceTone
  let status: String

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      ServiceDot(tone: tone)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).foregroundStyle(Palette.foreground)
        Text(status).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }
}

struct ServiceWords: View {
  let title: String
  let help: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title).foregroundStyle(Palette.foreground)
      if let help { Text(help).font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    }
  }
}

struct ServiceActions<Content: View>: View {
  @ViewBuilder let content: () -> Content
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    ViewThatFits(in: .horizontal) {
      if !size.isAccessibilitySize {
        HStack(spacing: 16) { content().fixedSize() }.frame(maxWidth: .infinity, alignment: .leading)
      }
      VStack(alignment: .leading, spacing: 12) { content() }.frame(maxWidth: .infinity, alignment: .leading)
    }
    .buttonStyle(ServiceButtonStyle())
  }
}

struct ServiceButtonStyle: ButtonStyle {
  @Environment(\.isEnabled) private var isEnabled

  #if os(macOS)
  private static let height: CGFloat = 24
  #else
  private static let height: CGFloat = 36
  #endif

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.subheadline.weight(.medium))
      .foregroundStyle(!isEnabled ? Palette.muted : configuration.role == .destructive ? Palette.destructive : Palette.primary)
      .frame(minHeight: Self.height)
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.6 : 1)
  }
}

struct ServiceProblem: View {
  let message: String?

  var body: some View {
    if let message {
      Text(message).foregroundStyle(Palette.destructive).fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("settings.service.problem")
    }
  }
}

struct ServiceLoad<Value: Sendable>: View {
  let page: ServicePage<Value>
  let title: String
  let failed: String

  var body: some View {
    if page.value == nil {
      if let error = page.pageError {
        Text(error).foregroundStyle(Palette.muted)
        Button("Try again") { Task { await page.refresh() } }.disabled(page.busy).accessibilityLabel("Try again. \(failed)")
      } else {
        ServiceWords(title: title, help: "Checking…")
      }
    }
  }
}

struct ServicePageProblem<Value: Sendable>: View {
  let page: ServicePage<Value>

  var body: some View {
    if page.value != nil, let error = page.pageError {
      Section {
        ServiceProblem(message: error)
        Button("Check again") { Task { await page.refresh() } }.disabled(page.busy).accessibilityIdentifier("settings.service.retry")
      }
    }
  }
}

struct ServiceOutcome<Value: Sendable>: View {
  let page: ServicePage<Value>
  let keys: [String]

  var body: some View {
    if let message = keys.lazy.compactMap({ page.error(for: $0) }).first {
      ServiceProblem(message: message)
      if message == ServicePage<Value>.unconfirmed {
        Button("Check again") { Task { await page.refresh() } }.disabled(page.busy).accessibilityIdentifier("settings.service.retry")
      }
    }
  }
}

struct ServiceSteps: View {
  let steps: [String]
  var cost: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text("\(index + 1).").monospacedDigit()
          ServiceStepText(text: step)
        }
        .accessibilityElement(children: .combine)
      }
      if let cost, !cost.isEmpty { Text("What it costs: \(cost)").fixedSize(horizontal: false, vertical: true) }
    }
    .font(.footnote)
    .foregroundStyle(Palette.muted)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct ServiceStepText: View {
  let text: String

  var body: some View {
    if let range = text.range(of: #": (docker run|uv tool install) "#, options: .regularExpression) {
      VStack(alignment: .leading, spacing: 4) {
        Text(String(text[..<range.lowerBound]) + ":")
        Text(String(text[text.index(range.lowerBound, offsetBy: 2)...]))
          .font(.caption.monospaced()).textSelection(.enabled)
          .padding(8).frame(maxWidth: .infinity, alignment: .leading)
          .background(Palette.accent, in: RoundedRectangle(cornerRadius: 8))
      }
      .fixedSize(horizontal: false, vertical: true)
    } else {
      Text(text).fixedSize(horizontal: false, vertical: true)
    }
  }
}

struct ServiceLinkRow: View {
  let label: String
  let url: URL

  var body: some View {
    Link(destination: url) {
      HStack(spacing: 6) {
        Text(label)
        Image(systemName: "arrow.up.right").imageScale(.small).accessibilityHidden(true)
      }
      .foregroundStyle(Palette.primary)
    }
  }
}

struct ServiceHouseholdRow: View {
  let workspace: ServicesWorkspace?
  let what: String
  var canAdd = true
  var add: (() -> Void)?

  var body: some View {
    if let words = workspace?.householdKey(what) {
      ServiceWords(title: words.title, help: words.help)
      if let add {
        ServiceActions { Button("Add your own", action: add).disabled(!canAdd).accessibilityIdentifier("settings.service.addOwn") }
      }
    }
  }
}

struct ServiceStorageNotice: View {
  let workspace: ServicesWorkspace?
  let available: Bool
  var what = "keys"

  var body: some View {
    if let words = workspace?.storageNotice(available: available, what: what) { ModelsFootnote(lines: [.init(text: words)]) }
  }
}
