import BotroomDesign
import BotroomFaces
import SwiftUI

struct DesignRoom: View {
  @State private var selected = DesignBot.samples[0]
  @State private var path: [DesignBot] = PreviewOptions.value("--screen") == "home" ? [] : [DesignBot.samples[0]]
  @State private var accountOpen = false

  var body: some View {
    Group {
      #if os(macOS)
      HStack(spacing: 0) {
        sidebar.frame(width: 248)
        Rectangle().fill(Palette.border.opacity(0.45)).frame(width: 1)
        VStack(spacing: 0) {
          Self.identity(selected).frame(maxWidth: .infinity).frame(height: 64)
          DesignConversation(bot: selected, nerdView: PreviewOptions.value("--nerd-view") == "on").id(selected.id)
        }
      }
      #else
      NavigationStack(path: $path) {
        List {
          ForEach(DesignBot.samples) { bot in
            NavigationLink(value: bot) { row(bot, selected: false) }
              .listRowSeparator(.hidden).listRowBackground(Palette.background)
              .listRowInsets(.init(top: 6, leading: 20, bottom: 6, trailing: 16))
          }
        }
        .listStyle(.plain).scrollContentBackground(.hidden)
        .background(Palette.background)
        .navigationTitle("Botroom")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .topBarLeading) {
            if path.isEmpty {
              Button { accountOpen = true } label: {
                Text("AM").font(.system(size: 11, weight: .medium)).frame(width: 32, height: 32)
                  .background(Palette.accent, in: Circle())
              }
              .accessibilityLabel("Account")
            }
          }
        }
        .toolbarBackground(.regularMaterial, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .navigationDestination(for: DesignBot.self) { bot in
          DesignConversation(bot: bot, nerdView: PreviewOptions.value("--nerd-view") == "on")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .principal) { Self.identity(bot) } }
            .toolbarBackground(.regularMaterial, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
        }
      }
      #endif
    }
    .foregroundStyle(Palette.foreground)
    .background(Palette.background)
    .tint(Palette.foreground)
    .sheet(isPresented: $accountOpen) {
      NavigationStack {
        VStack(spacing: 16) {
          Text("AM").font(.system(size: 22, weight: .medium)).frame(width: 64, height: 64)
            .background(Palette.accent, in: Circle())
          Text("Alex Morgan").font(.title2.weight(.semibold))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Palette.background)
        .navigationTitle("Account")
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Close") { accountOpen = false } } }
      }
      .presentationDetents([.medium])
    }
  }

  #if os(macOS)
  private var sidebar: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text("Botroom").font(.system(size: 20, weight: .semibold)).padding(.horizontal, 20).padding(.top, 48).padding(.bottom, 28)
      ForEach(DesignBot.samples) { bot in
        Button { selected = bot } label: { row(bot, selected: selected.id == bot.id) }
          .buttonStyle(.plain).padding(.horizontal, 8).padding(.vertical, 2)
      }
      Spacer()
      Button { accountOpen = true } label: { account }
        .buttonStyle(.plain).accessibilityLabel("Account")
        .padding(.horizontal, 16).padding(.vertical, 18)
    }
    .background(Palette.background)
  }
  #endif

  static func identity(_ bot: DesignBot) -> some View {
    HStack(spacing: 9) {
      BotFace(spec: bot.face, size: 28)
      Text(bot.name).font(DesignType.header)
    }
    .accessibilityElement(children: .combine)
  }

  private func row(_ bot: DesignBot, selected: Bool) -> some View {
    HStack(alignment: .center, spacing: 12) {
      #if os(macOS)
      BotFace(spec: bot.face, size: 32)
      #else
      BotFace(spec: bot.face, size: 44)
      #endif
      VStack(alignment: .leading, spacing: 5) {
        HStack(alignment: .firstTextBaseline) {
          Text(bot.name).font(DesignType.name)
          Spacer(minLength: 4)
        }
        Text(bot.preview).font(DesignType.preview).foregroundStyle(Palette.muted).lineLimit(1)
      }
    }
    #if os(macOS)
    .padding(.horizontal, 12).padding(.vertical, 12)
    #else
    .padding(.vertical, 8)
    #endif
    .background(selected ? Palette.accent.opacity(0.75) : .clear, in: RoundedRectangle(cornerRadius: 12))
    .contentShape(RoundedRectangle(cornerRadius: 12))
  }

  private var account: some View {
    HStack(spacing: 10) {
      Text("AM").font(.system(size: 11, weight: .medium))
        .frame(width: 28, height: 28).background(Palette.accent, in: Circle())
      Text("Alex Morgan").font(DesignType.preview.weight(.medium))
      Spacer()
      Image(systemName: "gearshape").font(.system(size: 15)).foregroundStyle(Palette.muted)
    }
  }
}
