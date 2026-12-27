import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
#if os(macOS)
import AppKit
#endif

struct CloudSection: View {
  let bot: RosterBot
  let name: String
  let cloud: CloudComputer
  let store: BotComputerStore
  @Binding var sheet: ComputerSheet?
  @State private var showsNotice = false
  @Environment(\.dynamicTypeSize) private var typeSize

  private var busy: Bool { store.work != nil }

  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: 10) {
        screen
        if cloud.sandboxRefused {
          Label("Browser sandbox unavailable on this computer", systemImage: "shield.slash").font(Typography.meta).foregroundStyle(Palette.muted)
        }
        if let note = store.note { Text(note).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("computer.note") }
        if let problem = store.problem, sheet == nil { ProfileFailure(words: problem, identifier: "computer.problem") }
        if !cloud.notice.isEmpty { notice }
      }
      .padding(.vertical, 4)
    } header: {
      Text("Cloud computer")
    }
  }

  @ViewBuilder private var screen: some View {
    if let job = cloud.controlled {
      controlled(job)
    } else {
      picture
      if let bots = cloud.bots {
        VStack(alignment: .leading, spacing: 6) {
          HStack(spacing: 10) {
            RosterFace(bot: bot, size: FaceSize.header).accessibilityHidden(true)
            Text(bots.needsYou ? "Needs you at the keyboard" : "\(name) has control").font(Typography.body).fixedSize(horizontal: false, vertical: true)
              .accessibilityIdentifier("computer.controller")
            Spacer(minLength: 0)
          }
          if bots.needsYou, let reason = bots.needsReason {
            Text(bots.needsHost.map { "\($0) · \(reason)" } ?? reason).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
          }
          WrappedRow(spacing: 14) {
            Button("Take control") { sheet = .takeOver(bots) }.buttonStyle(GroupButtonStyle(prominent: bots.needsYou)).disabled(busy).accessibilityIdentifier("computer.takeOver")
            if bots.view { liveLink }
          }
        }
      } else if let mine = cloud.mine {
        waiting("Starting a computer · \(mine.state.replacingOccurrences(of: "_", with: " "))", "Check again")
      } else {
        waiting("No computer running for this chat.", store.work == .starting ? "Starting…" : "Start a computer")
      }
    }
  }

  private func waiting(_ words: String, _ action: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(words).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("computer.state")
      Button(action) { Task { await store.start() } }.buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.start")
    }
  }

  @ViewBuilder private var picture: some View {
    if let held = cloud.picture {
      VStack(alignment: .leading, spacing: 8) {
        if held.version != nil {
          ScreenFrame(data: store.still, empty: "").accessibilityLabel("What \(name)’s computer last showed").accessibilityIdentifier("computer.still")
        }
        if let caption = cloud.caption(botName: name, hasPicture: store.still != nil) {
          Text(caption).font(Typography.meta).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("computer.caption")
        }
      }
    }
  }

  private func controlled(_ job: CloudJob) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        Circle().fill(Palette.foreground.opacity(0.7)).frame(width: 8, height: 8).accessibilityHidden(true)
        Text("You have control").font(Typography.meta).accessibilityIdentifier("computer.controller")
        Spacer(minLength: 0)
        Button { Task { await store.screenshot(job) } } label: {
          Image(systemName: "arrow.clockwise").font(.system(size: 14, weight: .medium)).foregroundStyle(Palette.foreground)
            .frame(width: CardLayout.isPhone ? 44 : 28, height: CardLayout.isPhone ? 44 : 28).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel("Refresh screenshot")
        .accessibilityIdentifier("computer.refresh")
      }
      ScreenFrame(data: store.shot?.jobId == job.id ? store.shot?.data : nil, empty: store.work == .acting ? "Taking a screenshot…" : "No screenshot yet") { point, size in
        guard !busy, let act = ComputerAct.click(x: point.x, y: point.y, width: size.width, height: size.height) else { return }
        Task { await store.click(act, on: job) }
      }
      .accessibilityLabel("\(name)’s cloud computer. Click to click there.")
      .accessibilityIdentifier("computer.screen")
      let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(WrappedRow(spacing: 8))
      layout {
        ForEach(ComputerControl.allCases, id: \.self) { control in
          Button { sheet = .control(control, job) } label: { HStack(spacing: 6) { Image(systemName: control.symbol).accessibilityHidden(true); Text(control.label).fixedSize() } }
            .buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.\(control.rawValue)")
        }
        if job.owner {
          Button { sheet = .release(job) } label: { Text("Release & pause").lineLimit(1).minimumScaleFactor(0.7) }.buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.release")
        } else {
          Button { Task { await store.handBack(job) } } label: { Text(store.work == .handingBack ? "Handing back…" : "Hand back").lineLimit(1).minimumScaleFactor(0.7) }.buttonStyle(GroupButtonStyle()).disabled(busy).accessibilityIdentifier("computer.handBack")
        }
      }
      Text(job.owner ? "Click the screenshot to interact. Your input stays on this computer and isn’t sent to the model."
           : "\(name) is waiting while you have control. Click the screenshot to interact—your input stays on this computer and isn’t sent to the model.")
        .font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      if job.view {
        liveLink
      } else {
        Text("Live screen view isn’t available on this host.").font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private var liveLink: some View {
    Button { sheet = .live(bot) } label: {
      HStack(spacing: 6) { Image(systemName: "play.display").accessibilityHidden(true); Text("Open the live screen").fixedSize() }
    }
    .buttonStyle(GroupButtonStyle(prominent: true))
    .accessibilityIdentifier("computer.openLive")
  }

  private var notice: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("A cloud computer pauses with its files kept when you’re done.").font(Typography.caption).foregroundStyle(Palette.muted)
        .fixedSize(horizontal: false, vertical: true)
      Button { showsNotice.toggle() } label: {
        HStack(spacing: 6) {
          Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).rotationEffect(.degrees(showsNotice ? 90 : 0)).accessibilityHidden(true)
          Text("How it works").font(Typography.caption)
        }
        .foregroundStyle(Palette.muted)
        .frame(minHeight: CardLayout.isPhone ? 36 : 24)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityValue(showsNotice ? "Expanded" : "Collapsed")
      if showsNotice { Text(cloud.notice).font(Typography.caption).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true) }
    }
  }
}

struct ScreenFrame: View {
  let data: Data?
  let empty: String
  var click: ((CGPoint, CGSize) -> Void)?

  var body: some View {
    Color.clear
      .aspectRatio(4 / 3, contentMode: .fit)
      .background(Palette.accent.opacity(0.5))
      .overlay {
        GeometryReader { space in
          if let image = data.flatMap(Self.image) {
            image.resizable().aspectRatio(contentMode: .fit)
              .frame(width: space.size.width, height: space.size.height)
              .contentShape(Rectangle())
              .gesture(SpatialTapGesture().onEnded { tap in click?(tap.location, space.size) }, isEnabled: click != nil)
          } else {
            Text(empty).font(Typography.meta).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
          }
        }
      }
      .clipShape(RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border))
      .accessibilityElement(children: .ignore)
      .accessibilityAddTraits(.isImage)
      .accessibilityValue(data == nil ? empty : "")
  }

  private static func image(_ data: Data) -> Image? {
    #if os(iOS)
    UIImage(data: data).map(Image.init(uiImage:))
    #else
    NSImage(data: data).map(Image.init(nsImage:))
    #endif
  }
}
