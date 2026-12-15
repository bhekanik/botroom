#if DEBUG
import BotroomCore
import BotroomDesign
import SwiftUI

struct MessageContentPrototype: View {
  static var requested: Bool { ProcessInfo.processInfo.arguments.contains("--message-content-prototype") }
  private let bot = RosterBot(id: "content-design", name: "ButlerBot")
  @State private var opened: String?

  var body: some View {
    VStack(spacing: 0) {
      FacePill(bot: bot).padding(.vertical, 12)
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          PersonBubble(text: "Can you put the weekend plan together?", bot: bot)
          BotBubble(text: "A slower Saturday, with time outside. I put the details in a page you can share.")
          VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .bottomLeading) {
              RoundedRectangle(cornerRadius: 12).fill(Palette.accent.gradient)
              Image(systemName: "leaf").font(.system(size: 72, weight: .ultraLight))
                .foregroundStyle(Palette.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
              Text("A little room to breathe").font(Typography.caption).padding(12)
            }
            .frame(height: 210)
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, lineWidth: 1))
            Text("A walk before lunch").font(Typography.caption).foregroundStyle(Palette.muted)
          }
          output("Weekend plan", subtitle: "Page", symbol: "doc.text", filled: false)
          output("weekend-checklist.pdf", subtitle: "PDF · 124 KB", symbol: "doc", filled: true)
          output("Saturday at a glance", subtitle: "Interactive card", symbol: "rectangle.on.rectangle", filled: true)
          VStack(alignment: .leading, spacing: 8) {
            Label("Route map", systemImage: "photo").foregroundStyle(Palette.muted)
            Button("Open original") { opened = "Route map" }.font(Typography.caption)
          }
          .frame(maxWidth: .infinity, minHeight: 150)
          .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
          if let opened { Text("Opened \(opened)").font(Typography.caption).foregroundStyle(Palette.muted) }
        }
        .padding(16).frame(maxWidth: 680)
        .frame(maxWidth: .infinity)
      }
      HStack {
        Image(systemName: "plus")
        Text("Message ButlerBot…").foregroundStyle(Palette.muted)
        Spacer()
        Image(systemName: "arrow.up.circle.fill")
      }
      .font(Typography.body).padding(16).background(Palette.card)
    }
    .foregroundStyle(Palette.foreground).background(Palette.background)
  }

  private func output(_ title: String, subtitle: String, symbol: String, filled: Bool) -> some View {
    Button { opened = title } label: {
      HStack(spacing: 12) {
        Image(systemName: symbol).font(.system(size: 20)).foregroundStyle(Palette.muted)
        VStack(alignment: .leading, spacing: 4) {
          Text(title).font(Typography.body).multilineTextAlignment(.leading)
          Text(subtitle).font(Typography.caption).foregroundStyle(Palette.muted)
        }
        Spacer(minLength: 8)
        Image(systemName: "arrow.up.right").font(.system(size: 13)).foregroundStyle(Palette.muted)
      }
      .padding(12).frame(minHeight: 56)
      .background(filled ? Palette.card : Palette.background, in: RoundedRectangle(cornerRadius: 14))
      .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border, lineWidth: 1))
      .contentShape(RoundedRectangle(cornerRadius: 14))
    }
    .buttonStyle(.plain).accessibilityLabel("Open \(title), \(subtitle)")
  }
}
#endif
