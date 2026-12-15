import BotroomDesign
import SwiftUI

struct DesignConversation: View {
  let bot: DesignBot
  var nerdView = false
  @State private var draft = ""
  @State private var quote: String?
  @State private var copied = false
  @State private var listening = false
  @State private var reaction: String?
  @State private var details = false
  @State private var pageOpen = false
  @State private var sent: [PreviewMessage] = []
  @State private var nearBottom = true
  @FocusState private var focused: Bool
  @Environment(\.accessibilityReduceMotion) private var reducedMotion

  private let reply = "A slower Saturday, with room to breathe. Keep the morning light and leave Sunday completely open."

  var body: some View {
    ScrollViewReader { position in
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        Text("Today").font(DesignType.caption.weight(.medium)).foregroundStyle(Palette.muted)
          .frame(maxWidth: .infinity).padding(.top, 12).padding(.bottom, 20)
        person("Can you put together a relaxed weekend in Edinburgh? Keep Sunday free.")
        .padding(.bottom, 28)
        if nerdView {
          Button { details = true } label: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Image(systemName: "chevron.right").font(.system(size: 11, weight: .medium)).accessibilityHidden(true)
              Text("Worked for 16 min · read 6 pages · made 1 page")
                .font(DesignType.caption).multilineTextAlignment(.leading)
            }
            .foregroundStyle(Palette.muted)
            .frame(minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain).accessibilityIdentifier("design.workSummary")
          .padding(.bottom, 12)
        }
        VStack(alignment: .leading, spacing: 18) {
          Text(reply).font(DesignType.body).lineSpacing(4)
          VStack(alignment: .leading, spacing: 14) {
            Text("A little room in the day").font(DesignType.heading)
            point("Morning", "Coffee and a walk through Stockbridge. No early start.")
            point("Lunch", "A table nearby, with time to linger.")
            point("Afternoon", "One gallery, then back whenever you feel like it.")
          }
          Text("I put the addresses and timings in one page, so you can keep your phone away while you’re out.")
            .font(DesignType.body).lineSpacing(4)
        }
        .textSelection(.enabled)
        actions.padding(.top, 8).padding(.bottom, 16)
        page.padding(.bottom, 24)
        if listening {
          HStack(spacing: 12) {
            Button { listening = false } label: { Image(systemName: "pause.fill").frame(width: 36, height: 36) }
            Text("Reading this reply").font(.system(size: 13))
            Spacer()
            Button { listening = false } label: { Image(systemName: "xmark").frame(width: 36, height: 36) }
          }
          .padding(8).background(Palette.accent, in: RoundedRectangle(cornerRadius: 16))
          .padding(.bottom, 20)
        }
        ForEach(sent) { message in
          person(message.text)
          .padding(.top, 20)
        }
        Color.clear.frame(height: 1).id("design.latest")
          .onScrollVisibilityChange { nearBottom = $0 }
      }
      .frame(maxWidth: 680).padding(.horizontal, 24).padding(.bottom, 16)
      .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    .defaultScrollAnchor(.bottom)
    .defaultScrollAnchor(.top, for: .alignment)
    .overlay(alignment: .bottom) {
      if !nearBottom {
        HStack {
          Spacer()
          Button {
            withAnimation(reducedMotion ? nil : .easeOut(duration: 0.2)) { position.scrollTo("design.latest", anchor: .bottom) }
          } label: {
            Image(systemName: "chevron.down").font(.system(size: 14, weight: .semibold))
              .frame(width: 36, height: 36).background(Palette.card, in: Circle())
              .overlay(Circle().strokeBorder(Palette.border.opacity(0.6), lineWidth: 0.5))
              .frame(width: 44, height: 44).contentShape(Circle())
          }
          .buttonStyle(.plain).accessibilityLabel("Jump to latest").accessibilityIdentifier("design.jump")
        }
        .frame(maxWidth: 728).padding(.horizontal, 16).padding(.bottom, 8)
      }
    }
    .background(Palette.background)
    .safeAreaInset(edge: .bottom, spacing: 0) {
      DesignComposer(botName: bot.name, draft: $draft, quote: $quote, focused: $focused) {
        guard !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        sent.append(PreviewMessage(text: draft))
        draft = ""
        quote = nil
      }
        .frame(maxWidth: 728).padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 10)
        .frame(maxWidth: .infinity)
        .background {
          LinearGradient(colors: [Palette.background.opacity(0), Palette.background, Palette.background], startPoint: .top, endPoint: .bottom)
            .padding(.top, -20).ignoresSafeArea(edges: .bottom)
        }
    }
    .sheet(isPresented: $details) {
      VStack(alignment: .leading, spacing: 16) {
        Text("How was this done?").font(.title2.weight(.semibold))
        Text("This design preview uses a fixed, synthetic conversation. No bot, account or service ran.")
        Button("Close") { details = false }
      }
      .padding(28).frame(minWidth: 280, minHeight: 200)
      .presentationDetents([.medium])
    }
    .sheet(isPresented: $pageOpen) {
      NavigationStack {
        ScrollView {
          VStack(alignment: .leading, spacing: 20) {
            Text("Edinburgh, at your own pace").font(DesignType.heading)
            Text(reply).font(DesignType.body).lineSpacing(4)
            point("Morning", "Coffee and a walk through Stockbridge. No early start.")
            point("Lunch", "A table nearby, with time to linger.")
            point("Afternoon", "One gallery, then back whenever you feel like it.")
          }
          .padding(24)
        }
        .background(Palette.background)
        .navigationTitle("Page")
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Close") { pageOpen = false } } }
      }
      .presentationDetents([.medium, .large])
    }
    }
  }

  private func point(_ title: String, _ words: String) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      Text("•").foregroundStyle(Palette.muted)
      Text("**\(title).** \(words)").font(DesignType.body).lineSpacing(4)
    }
  }

  private func person(_ words: String) -> some View {
    HStack {
      Spacer(minLength: 48)
      HStack(spacing: 0) {
        Spacer(minLength: 0)
        Text(words).font(DesignType.body).lineSpacing(4)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.horizontal, 16).padding(.vertical, 12)
          .background(Palette.accent, in: RoundedRectangle(cornerRadius: 22))
          .textSelection(.enabled)
      }
      .frame(maxWidth: 520, alignment: .trailing)
    }
  }

  private var actions: some View {
    HStack(spacing: 0) {
      action(copied ? "checkmark" : "doc.on.doc", name: copied ? "Copied" : "Copy") { copied = true }
      action("speaker.wave.2", name: "Listen") { listening.toggle() }
      action("arrowshape.turn.up.left", name: "Reply") { quote = reply; focused = true }
      Menu {
        Button("Thumbs up") { reaction = "👍" }
        Button("Heart") { reaction = "❤️" }
        if reaction != nil { Button("Remove reaction") { reaction = nil } }
      } label: { Image(systemName: "face.smiling").frame(width: 44, height: 44).contentShape(Rectangle()) }
      .accessibilityLabel("React")
      .frame(width: 44, height: 44)
      Menu {
        Button("How was this done?") { details = true }
      } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(Rectangle()) }
      .accessibilityLabel("More actions")
      .frame(width: 44, height: 44)
      if let reaction { Text(reaction).padding(.horizontal, 8).padding(.vertical, 5).background(Palette.accent, in: Capsule()) }
      Spacer(minLength: 0)
    }
    .font(.system(size: 16, weight: .regular))
    .foregroundStyle(Palette.muted).buttonStyle(.plain)
    #if os(macOS)
    .menuStyle(.borderlessButton)
    .menuIndicator(.hidden)
    #endif
  }

  private func action(_ symbol: String, name: String, run: @escaping () -> Void) -> some View {
    Button(action: run) { Image(systemName: symbol).frame(width: 44, height: 44).contentShape(Rectangle()) }
      .accessibilityLabel(name)
      .help(name)
  }

  private var page: some View {
    Button { pageOpen = true } label: {
      HStack(spacing: 12) {
        Image(systemName: "doc.text").font(.system(size: 20, weight: .regular)).foregroundStyle(Palette.muted)
          .frame(width: 44, height: 44).background(Palette.accent.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
        VStack(alignment: .leading, spacing: 4) {
          Text("Edinburgh, at your own pace").font(DesignType.body.weight(.medium))
          Text("Page").font(DesignType.caption).foregroundStyle(Palette.muted)
        }
        Spacer(minLength: 8)
        Image(systemName: "arrow.up.right").font(.system(size: 13, weight: .medium)).foregroundStyle(Palette.muted)
      }
      .padding(14).background(Palette.card, in: RoundedRectangle(cornerRadius: 18))
      .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Palette.border.opacity(0.5), lineWidth: 0.5))
      .contentShape(RoundedRectangle(cornerRadius: 18))
    }
    .buttonStyle(.plain)
  }
}

private struct PreviewMessage: Identifiable { let id = UUID(); let text: String }
