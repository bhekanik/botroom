import BotroomCore
import BotroomDesign
import BotroomFaces
import BotroomRoom
import SwiftUI
#if os(macOS)
import AppKit
#endif

enum RoomBots {
  static func of(_ bots: [RosterBot]) -> [RoomBot] {
    bots.map { bot in
      let activity = bot.activity
      let state = ActivityState(server: activity?.state)
      return RoomBot(id: bot.id, name: bot.name, face: RosterFace.spec(for: bot), state: state, label: activity?.label ?? "",
                     with: state == .working ? activity?.with : nil)
    }
  }

  static func lastBotKey(_ profile: ConnectionProfile) -> String { "room.lastBot.\(profile.partition)" }

  static let chrome = RoomChrome(foreground: Palette.foreground, muted: Palette.muted, info: Palette.info)

  static var fixedInstant: Date? {
    #if DEBUG
    if let value = ProcessInfo.processInfo.environment["BOTROOM_FIXTURE_ROOM_TIME"], let ms = Double(value) {
      return Date(timeIntervalSince1970: ms / 1000)
    }
    #endif
    return nil
  }
}

#if os(iOS)
struct RoomScreen: View {
  let room: RoomStore
  @Bindable var account: AccountStore
  let close: () -> Void
  let open: (String) -> Void

  var body: some View {
    let bots = RoomBots.of(room.rosterBots)
    let picked = RoomRoster.visible(bots, max: RoomRoster.phoneMax, id: \.id, state: \.state)
    NavigationStack {
      VStack(spacing: 0) {
        ConnectionLine(store: account, room: room)
        GeometryReader { space in
          VStack(alignment: .leading, spacing: 14) {
            Text(RoomHeader.summary(bots, needs: room.attentionCount ?? 0))
              .font(Typography.body)
              .foregroundStyle(Palette.muted)
              .padding(.horizontal, 20)
              .accessibilityIdentifier("room.summary")
            RoomView(bots: picked.shown, timeZone: .autoupdatingCurrent, paused: !room.isStreaming, hidden: picked.hidden, chrome: RoomBots.chrome,
                     instant: RoomBots.fixedInstant) { botId in
              Haptics.play(.tap)
              open(botId)
            }
              .frame(height: min(space.size.width * 1.15, space.size.height * 0.78))
              .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
              .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Palette.border.opacity(0.65), lineWidth: 1))
              .padding(.horizontal, 16)
            Text("Tap any bot to open its conversation")
              .font(Typography.caption)
              .foregroundStyle(Palette.muted)
              .frame(maxWidth: .infinity)
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
        }
      }
      .background(Palette.background)
      .navigationTitle(Copy.room)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button(role: .close) {
            Haptics.play(.soft)
            close()
          }.accessibilityIdentifier("room.close")
        }
      }
    }
    .modifier(MotionPreferences())
    .foregroundStyle(Palette.foreground)
    .tint(Palette.foreground)
  }
}
#endif

#if os(macOS)
public enum RoomWindowScene {
  public static let id = "room"
}

public struct RoomWindow: View {
  let rooms: RoomHub
  @Bindable var account: AccountStore
  @Environment(\.openWindow) private var openWindow
  @Environment(NotificationCoordinator.self) private var notifications: NotificationCoordinator?
  @Environment(\.scenePhase) private var scenePhase

  public init(rooms: RoomHub, account: AccountStore) {
    self.rooms = rooms
    self.account = account
  }

  public var body: some View {
    Group {
      if let profile = account.currentProfile, let room = rooms.room(for: profile) {
        MacRoomStage(room: room, account: account, background: scenePhase == .background, open: open)
          .id(profile.partition)
      } else {
        Text(Copy.signInFirst)
          .font(Typography.body)
          .foregroundStyle(Palette.muted)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .frame(minWidth: 640, minHeight: 400)
    .background(Palette.background)
    .modifier(MotionPreferences())
    .modifier(AppearancePreferences())
    .foregroundStyle(Palette.foreground)
    .tint(Palette.primary)
  }

  private func open(_ botId: String) {
    notifications?.pendingLink = .bot(botId: botId)
    NSApp.activate()
    openWindow(id: MainWindow.id)
  }
}

private struct MacRoomStage: View {
  let room: RoomStore
  let account: AccountStore
  let background: Bool
  let open: (String) -> Void
  @AppStorage private var lastBotId: String?

  init(room: RoomStore, account: AccountStore, background: Bool, open: @escaping (String) -> Void) {
    self.room = room
    self.account = account
    self.background = background
    self.open = open
    _lastBotId = AppStorage(RoomBots.lastBotKey(room.profile))
  }

  var body: some View {
    let bots = RoomBots.of(room.rosterBots)
    let lastBot = bots.first { $0.id == lastBotId }
    VStack(spacing: 0) {
      ConnectionLine(store: account, room: room)
      RoomView(bots: bots, timeZone: .autoupdatingCurrent, paused: !room.isStreaming || background,
               header: RoomHeader(title: nil, summary: RoomHeader.summary(bots, needs: room.attentionCount ?? 0)),
               chrome: RoomBots.chrome, instant: RoomBots.fixedInstant) { botId in
        Haptics.play(.tap)
        open(botId)
      }
        .overlay(alignment: .topTrailing) {
          if let lastBot {
            Button {
              Haptics.play(.tap)
              open(lastBot.id)
            } label: {
              HStack(spacing: 6) {
                Text("Continue").foregroundStyle(Palette.muted)
                Text(lastBot.name).fontWeight(.medium).foregroundStyle(Palette.foreground).lineLimit(1)
                Image(systemName: "arrow.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Palette.muted)
              }
              .font(Typography.caption)
              .padding(.horizontal, 12)
              .padding(.vertical, 6)
              .background(Palette.card.opacity(0.88), in: Capsule())
              .overlay(Capsule().strokeBorder(Palette.border, lineWidth: 1))
              .contentShape(Capsule())
            }
            .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 16, hoverOpacity: 0.55))
            .accessibilityIdentifier("room.continue")
            .padding(.top, 20)
            .padding(.trailing, 28)
          }
        }
    }
    .environment(\.facesPaused, !room.isStreaming)
    .environment(\.faceArrivalEpoch, room.activityEpoch)
  }
}

#endif
