#if os(macOS)
import AppKit
import BotroomCore
import BotroomDesign
import SwiftUI

public struct BotroomCommands: Commands {
  @Bindable var account: AccountStore
  @Environment(\.openWindow) private var openWindow
  @FocusedBinding(\.conversationTextSize) private var textSize: Int?
  @FocusedValue(\.searchCommands) private var search: SearchCommands?
  @FocusedValue(\.newBot) private var newBot
  @FocusedValue(\.dictationCommand) private var dictation
  @FocusedValue(\.shortcutsCommand) private var shortcuts

  public init(account: AccountStore) { self.account = account }

  public var body: some Commands {
    CommandGroup(after: .pasteboard) {
      Divider()
      Button(SearchWords.find(in: search?.botName)) { search?.find() }
        .keyboardShortcut("f")
        .disabled(search?.botName == nil)
      Button(SearchWords.menuItem) { search?.search() }
        .keyboardShortcut("k")
        .disabled(search == nil)
    }
    CommandGroup(replacing: .newItem) {
      Button(Copy.newBot) { newBot?.run() }.keyboardShortcut("n").disabled(newBot == nil)
    }
    CommandGroup(after: .sidebar) {
      Button(Copy.biggerText) {
        if let textSize { self.textSize = ConversationTextSize.bounded(textSize + 1) }
      }
      .keyboardShortcut("+")
      .disabled(textSize == nil || (textSize ?? ConversationTextSize.normal) >= ConversationTextSize.limits.upperBound)
      Button(Copy.smallerText) {
        if let textSize { self.textSize = ConversationTextSize.bounded(textSize - 1) }
      }
      .keyboardShortcut("-")
      .disabled(textSize == nil || (textSize ?? ConversationTextSize.normal) <= ConversationTextSize.limits.lowerBound)
      Button("Actual Text Size") {
        if textSize != nil { self.textSize = ConversationTextSize.normal }
      }
      .disabled(textSize == nil || textSize == ConversationTextSize.normal)
    }
    CommandMenu("Conversation") {
      Button(dictation?.recording == true ? "Stop and Transcribe" : "Dictate") { dictation?.toggle() }
        .keyboardShortcut("d")
        .disabled(dictation?.enabled != true)
    }
    MessageMenuCommands()
    VoiceModeCommands()
    CommandGroup(before: .windowList) {
      Button("Botroom") {
        NSApp.activate()
        openWindow(id: MainWindow.id)
      }
      .keyboardShortcut("0")
      Button(Copy.room) {
        NSApp.activate()
        openWindow(id: RoomWindowScene.id)
      }
      .keyboardShortcut("0", modifiers: [.command, .option])
      Divider()
    }
    CommandGroup(replacing: .help) {
      Button("Keyboard Shortcuts") { shortcuts?.open() }
        .keyboardShortcut("/")
        .disabled(shortcuts == nil)
      Button(Copy.openOnWeb) {
        if let origin = (account.currentProfile?.address ?? account.lastAddress)?.origin {
          NSWorkspace.shared.open(origin)
        }
      }
      .disabled(account.currentProfile == nil && account.lastAddress == nil)
    }
  }
}

struct SearchCommands {
  let botName: String?
  let find: () -> Void
  let search: () -> Void
}

private enum SearchCommandsKey: FocusedValueKey { typealias Value = SearchCommands }

private enum ConversationTextSizeKey: FocusedValueKey { typealias Value = Binding<Int> }

extension FocusedValues {
  var searchCommands: SearchCommands? {
    get { self[SearchCommandsKey.self] }
    set { self[SearchCommandsKey.self] = newValue }
  }
  var conversationTextSize: Binding<Int>? {
    get { self[ConversationTextSizeKey.self] }
    set { self[ConversationTextSizeKey.self] = newValue }
  }
}

public final class BotroomAppDelegate: NSObject, NSApplicationDelegate {
  public func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
}
#endif
