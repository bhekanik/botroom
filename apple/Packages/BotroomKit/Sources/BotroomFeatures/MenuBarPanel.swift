#if os(macOS)
import AppKit
import BotroomCore
import BotroomDesign
import BotroomFaces
import ServiceManagement
import SwiftUI

public enum MainWindow {
  public static let id = "main"
}

public struct MenuBarPanel: View {
  let rooms: RoomHub
  @Bindable var account: AccountStore
  var messageABot: (() -> Void)?
  @Environment(\.openWindow) private var openWindow
  @Environment(\.dismiss) private var dismiss
  @State private var launchAtLogin = SMAppService.mainApp.status == .enabled

  public init(rooms: RoomHub, account: AccountStore, messageABot: (() -> Void)? = nil) {
    self.rooms = rooms
    self.account = account
    self.messageABot = messageABot
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let profile = account.currentProfile, let room = rooms.room(for: profile) {
        ConnectionLine(store: account, room: room)
        if let calls = CallCoordinator.installed, calls.isCallActive, let botId = calls.activeBotId {
          activeCallRow(calls: calls, botId: botId, room: room)
          Divider().padding(.vertical, 4)
        }
        sections(
          MenuBarGlance(bots: room.rosterBots, groups: room.groups.summaries, attentionCount: room.attentionCount),
          room: room
        )
          .environment(\.facesPaused, !room.isStreaming)
          .environment(\.faceArrivalEpoch, room.activityEpoch)
      } else {
        PanelNote(text: account.currentProfile == nil ? Copy.signInFirst : Copy.nothingRunning)
      }
      Divider().padding(.vertical, 4)
      if let messageABot {
        PanelAction(title: Copy.messageABot, keys: "⌃⌥Space") { dismiss(); messageABot() }
      }
      PanelToggleAction(title: "Launch at Login", isOn: $launchAtLogin) { enabled in
        do {
          if enabled {
            try SMAppService.mainApp.register()
          } else {
            try SMAppService.mainApp.unregister()
          }
        } catch {
          launchAtLogin = SMAppService.mainApp.status == .enabled
        }
      }
      PanelAction(title: Copy.openBotroom, keys: "⌘0", action: openMain)
        .keyboardShortcut("0")
        .accessibilityIdentifier("menuBar.openBotroom")
    }
    .padding(.vertical, 6)
    .modifier(MotionPreferences())
    .modifier(AppearancePreferences())
    .frame(width: 320)
    .foregroundStyle(Palette.foreground)
    .tint(Palette.primary)
    .onAppear {
      launchAtLogin = SMAppService.mainApp.status == .enabled
    }
  }

  @ViewBuilder private func sections(_ glance: MenuBarGlance, room: RoomStore) -> some View {
    let waiting = (room.attention.snapshot?.items ?? []).filter { $0.section == .waiting }
    let unread = (room.attention.snapshot?.items ?? []).filter { $0.section == .results }
    if !waiting.isEmpty {
      PanelHeading(text: "Needs you")
      ForEach(waiting.prefix(4)) { item in
        PanelWaitingRow(item: item, bot: item.botId.flatMap { id in room.bots.first(where: { $0.id == id }) }) {
          openWaitingItem(item, in: room)
        }
        if item.dismissalTarget != nil { DismissReminder(row: item, room: room) }
      }
      if !glance.working.isEmpty || !unread.isEmpty {
        Divider().padding(.vertical, 4)
      }
    }
    if !glance.working.isEmpty {
      PanelHeading(text: Copy.working)
      ForEach(glance.working) { bot in
        PanelBotRow(bot: bot, trailing: bot.activity?.since) {
          openBot(bot.id, in: room)
        }
      }
      if !unread.isEmpty {
        Divider().padding(.vertical, 4)
      }
    }
    if !unread.isEmpty {
      PanelHeading(text: "Unread replies")
      ForEach(unread.prefix(3)) { item in
        PanelWaitingRow(item: item, bot: item.botId.flatMap { id in room.bots.first(where: { $0.id == id }) }) {
          openWaitingItem(item, in: room)
        }
      }
    }
    if waiting.isEmpty && glance.working.isEmpty && unread.isEmpty {
      PanelNote(text: Copy.nothingRunning)
    }
  }

  private func openBot(_ botId: String, in room: RoomStore) {
    if let chatId = room.chatIds[botId] {
      NotificationCoordinator.installed?.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
    } else {
      NotificationCoordinator.installed?.pendingLink = .bot(botId: botId)
    }
    openMain()
  }

  private func openWaitingItem(_ item: WaitingItem, in room: RoomStore) {
    if let groupId = item.groupId {
      NotificationCoordinator.installed?.pendingLink = .group(id: groupId, entry: item.anchor)
    } else if let botId = item.botId, let chatId = item.chatId ?? room.chatIds[botId] {
      let card = item.section == .waiting ? item.anchor : nil
      NotificationCoordinator.installed?.pendingLink = .conversation(botId: botId, chatId: chatId, card: card)
    } else if let botId = item.botId {
      NotificationCoordinator.installed?.pendingLink = .bot(botId: botId)
    }
    openMain()
  }

  private func openMain() {
    dismiss()
    NSApp.activate()
    openWindow(id: MainWindow.id)
  }

  private func activeCallRow(calls: CallCoordinator, botId: String, room: RoomStore) -> some View {
    let bot = room.bots.first(where: { $0.id == botId })
    let name = bot?.name ?? calls.activeBotName ?? "Botroom"
    return HStack(spacing: 10) {
      Button {
        if let chatId = calls.activeChatId ?? room.chatIds[botId] {
          NotificationCoordinator.installed?.pendingLink = .conversation(botId: botId, chatId: chatId, card: nil)
        } else {
          NotificationCoordinator.installed?.pendingLink = .bot(botId: botId)
        }
        openMain()
      } label: {
        HStack(spacing: 8) {
          if let bot {
            RosterFace(bot: bot, size: 22)
          } else {
            Image(systemName: "phone.fill")
              .font(.system(size: 12, weight: .semibold))
              .foregroundStyle(Palette.destructive)
          }
          VStack(alignment: .leading, spacing: 1) {
            Text("On a call with \(name)")
              .font(Typography.meta.weight(.semibold))
              .foregroundStyle(Palette.foreground)
              .lineLimit(1)
            if let started = calls.context.connectedAt, calls.isConnected {
              CallElapsedText(since: started)
                .foregroundStyle(Palette.muted)
            } else {
              Text("Connecting…")
                .font(Typography.caption)
                .foregroundStyle(Palette.muted)
            }
          }
          Spacer(minLength: 4)
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)

      Button {
        Haptics.play(.stop)
        calls.endCall()
      } label: {
        Image(systemName: "phone.down.fill")
          .font(.system(size: 11, weight: .semibold))
          .foregroundStyle(Palette.onDestructive)
          .frame(width: 26, height: 26)
          .background(Palette.destructiveFill, in: Circle())
      }
      .buttonStyle(TactilePressStyle(scale: 0.92))
      .accessibilityLabel("End call with \(name)")
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 6)
  }
}

private struct PanelHeading: View {
  let text: String
  var body: some View {
    Text(text)
      .font(Typography.caption)
      .foregroundStyle(Palette.muted)
      .padding(.horizontal, 14)
      .padding(.top, 6)
      .padding(.bottom, 2)
      .accessibilityAddTraits(.isHeader)
  }
}

private struct PanelNote: View {
  let text: String
  var body: some View {
    Text(text)
      .font(Typography.meta)
      .foregroundStyle(Palette.muted)
      .padding(.horizontal, 14)
      .padding(.vertical, 6)
  }
}

private struct PanelBotRow: View {
  let bot: RosterBot
  let trailing: Date?
  let action: () -> Void

  var body: some View {
    HoverRow(action: action) {
      HStack(spacing: 10) {
        RosterFace(bot: bot, size: FaceSize.row)
        VStack(alignment: .leading, spacing: 1) {
          Text(bot.name).font(Typography.name).lineLimit(1)
          if let label = bot.activity?.label, !label.isEmpty {
            Text(label).font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(1)
          }
        }
        Spacer(minLength: 8)
        if let trailing {
          Text(trailing, format: .relative(presentation: .numeric, unitsStyle: .narrow))
            .font(Typography.caption)
            .monospacedDigit()
            .foregroundStyle(Palette.muted)
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel(Text([bot.name, bot.activity?.label].compactMap { $0 }.joined(separator: ", ")))
  }
}

private struct PanelWaitingRow: View {
  let item: WaitingItem
  let bot: RosterBot?
  let action: () -> Void

  var body: some View {
    HoverRow(action: action) {
      HStack(spacing: 10) {
        if let bot {
          RosterFace(bot: bot, size: FaceSize.row)
        } else {
          Image(systemName: item.section == .waiting ? "hand.raised.fill" : "bubble.left.fill")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(item.section == .waiting ? Palette.rosterInput : Palette.muted)
            .frame(width: 24, height: 24)
        }
        VStack(alignment: .leading, spacing: 1) {
          Text(item.title).font(Typography.name).lineLimit(1)
          if !item.detail.isEmpty {
            Text(item.detail).font(Typography.meta).foregroundStyle(Palette.muted).lineLimit(2)
          }
        }
        Spacer(minLength: 8)
        if let age = item.age() {
          Text(age)
            .font(Typography.caption)
            .monospacedDigit()
            .foregroundStyle(Palette.muted)
        }
      }
    }
  }
}

private struct PanelToggleAction: View {
  let title: String
  @Binding var isOn: Bool
  let onChange: (Bool) -> Void

  var body: some View {
    HoverRow {
      isOn.toggle()
      onChange(isOn)
    } label: {
      HStack {
        Text(title).font(Typography.body)
        Spacer()
        Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
          .font(.system(size: 14))
          .foregroundStyle(isOn ? Palette.toggleOn : Palette.muted)
      }
      .frame(minHeight: 22)
    }
  }
}

private struct PanelAction: View {
  let title: String
  let keys: String
  let action: () -> Void

  var body: some View {
    HoverRow(action: action) {
      HStack {
        Text(title).font(Typography.body)
        Spacer()
        Text(keys).font(Typography.meta).foregroundStyle(Palette.muted).accessibilityHidden(true)
      }
      .frame(minHeight: 22)
    }
  }
}

private struct HoverRow<Label: View>: View {
  let action: () -> Void
  @ViewBuilder let label: Label
  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      label
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(hovering ? Palette.accent : .clear, in: RoundedRectangle(cornerRadius: 6))
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 6)
    .onHover { hovering = $0 }
  }
}
#endif
