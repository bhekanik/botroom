import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
import WebKit

struct LiveScreenView: View {
  let bot: RosterBot
  let name: String
  let store: BotComputerStore
  let address: BotroomAddress
  @State private var controller: LiveScreenController?
  @State private var sheet: ComputerSheet?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.dynamicTypeSize) private var typeSize

  static let closed = "The live screen closed."

  private struct Visit: Equatable { let target: LiveTarget?; let chat: String? }

  private var cloud: CloudComputer? { store.value?.cloud }
  private var target: LiveTarget? { scenePhase == .background ? nil : cloud?.live }
  private var busy: Bool { store.work != nil }
  private var shown: LiveTarget? { controller?.target ?? cloud?.live }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      header
      screen.layoutPriority(1)
      if let ended = controller?.ended { reopen(ended) }
      if case .refused(let words) = controller?.phase { ProfileFailure(words: words, identifier: "computer.live.problem") { Task { await controller?.reopen() } } }
      if let target = cloud?.live {
        actions(target)
        if let note = target.note(botName: name) {
          Text(note).font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("computer.live.note")
        }
      }
      if let problem = store.problem, sheet == nil { ProfileFailure(words: problem, identifier: "computer.problem") }
    }
    .padding(16)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(Palette.background)
    #if os(macOS)
    .frame(minWidth: 720, idealWidth: 1000, minHeight: 620, idealHeight: 880)
    #endif
    .task { await store.watch() }
    .task(id: Visit(target: target, chat: store.value?.chatId)) {
      if controller == nil, let access = store.liveAccess { controller = LiveScreenController(access: access, signedOut: store.liveSignedOut) }
      await controller?.show(target)
    }
    .onDisappear { controller?.stop() }
    .sheet(item: $sheet) { ComputerSheetView(sheet: $0, name: name, store: store, address: address) }
  }

  @ViewBuilder private var header: some View {
    if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 10) { lead; Spacer(minLength: 8); done }
        label
      }
    } else {
      HStack(spacing: 10) { lead; label; Spacer(minLength: 8); done }
    }
  }

  @ViewBuilder private var lead: some View {
    if shown?.mode == .control {
      Circle().fill(Palette.foreground.opacity(0.7)).frame(width: 8, height: 8).accessibilityHidden(true)
    } else {
      RosterFace(bot: bot, size: FaceSize.header).accessibilityHidden(true)
    }
  }

  private var label: some View {
    Text(shown?.label(botName: name, inUse: cloud?.bots?.inUse ?? true) ?? name).font(Typography.body.weight(.medium)).foregroundStyle(Palette.foreground)
      .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("computer.live.label")
  }

  private var done: some View {
    Button(Copy.done) { dismiss() }.buttonStyle(GroupButtonStyle()).accessibilityIdentifier("computer.live.done")
  }

  private var screen: some View {
    Color.clear
      .aspectRatio(4 / 3, contentMode: .fit)
      .frame(maxWidth: .infinity)
      .background(Palette.accent.opacity(0.5))
      .overlay {
        if let controller, controller.phase == .showing, let view = controller.view {
          LiveWeb(view: view).id(ObjectIdentifier(view))
        } else if controller?.phase == .reading || (controller == nil && cloud?.live != nil) {
          Text("Opening the screen…").font(Typography.meta).foregroundStyle(Palette.muted)
        } else if cloud?.live == nil {
          Text(Self.closed).font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("computer.live.closed")
        }
      }
      .clipShape(RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border))
      .accessibilityElement(children: .contain)
      .accessibilityLabel("\(name)’s cloud computer")
      .accessibilityIdentifier("computer.live.screen")
  }

  private func reopen(_ words: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("computer.live.ended")
      ProfileAction("Open again", identifier: "computer.live.reopen") { Task { await controller?.reopen() } }
    }
  }

  private func actions(_ target: LiveTarget) -> some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(WrappedRow(spacing: 8))
    return layout {
      if target.mode == .control, let job = cloud?.controlled {
        ForEach(Self.controls, id: \.self) { control in
          Button { sheet = .control(control, job) } label: { HStack(spacing: 6) { Image(systemName: control.symbol).accessibilityHidden(true); Text(control.label).fixedSize() } }
            .buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.live.\(control.rawValue)")
        }
        if job.owner {
          Button("Release & pause") { sheet = .release(job) }.buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.live.release")
        } else {
          Button(store.work == .handingBack ? "Handing back…" : "Hand back") { Task { await store.handBack(job) } }.buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.live.handBack")
        }
      } else if let job = cloud?.bots {
        Button("Take over") { sheet = .takeOver(job) }.buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.live.takeOver")
      }
    }
  }

  #if os(iOS)
  static let controls: [ComputerControl] = [.type, .press, .shell]
  #else
  static let controls: [ComputerControl] = [.shell]
  #endif
}

private struct LiveWeb {
  let view: WKWebView
}

#if os(iOS)
extension LiveWeb: UIViewRepresentable {
  func makeUIView(context: Context) -> WKWebView { view }
  func updateUIView(_ view: WKWebView, context: Context) {}
}
#else
extension LiveWeb: NSViewRepresentable {
  func makeNSView(context: Context) -> WKWebView { view }
  func updateNSView(_ view: WKWebView, context: Context) {}
}
#endif

extension View {
  func computerSheets(_ sheet: Binding<ComputerSheet?>, name: String, store: BotComputerStore, address: BotroomAddress) -> some View {
    let live = Binding<ComputerSheet?>(get: { sheet.wrappedValue?.isLive == true ? sheet.wrappedValue : nil }, set: { sheet.wrappedValue = $0 })
    let other = Binding<ComputerSheet?>(get: { sheet.wrappedValue?.isLive == true ? nil : sheet.wrappedValue }, set: { sheet.wrappedValue = $0 })
    #if os(iOS)
    return self.sheet(item: other) { ComputerSheetView(sheet: $0, name: name, store: store, address: address) }
      .fullScreenCover(item: live) { ComputerSheetView(sheet: $0, name: name, store: store, address: address) }
    #else
    return self.sheet(item: other) { ComputerSheetView(sheet: $0, name: name, store: store, address: address) }
      .sheet(item: live) { ComputerSheetView(sheet: $0, name: name, store: store, address: address) }
    #endif
  }
}
