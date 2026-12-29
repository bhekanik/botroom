import BotroomCore
import BotroomDesign
import SwiftUI

enum LibrarySheet: Identifiable {
  case remove(LibraryFile)
  case deleteRequest(LibraryFile)
  case deletePage(BotPage)

  var id: String {
    switch self {
    case .remove(let item): "remove-\(item.id)"
    case .deleteRequest(let item): "request-\(item.id)"
    case .deletePage(let page): "page-\(page.id)"
    }
  }
}

struct LibrarySheetView: View {
  let sheet: LibrarySheet
  let name: String
  let store: BotLibraryStore

  var body: some View {
    switch sheet {
    case .remove(let item):
      ConfirmSheet(title: "Remove \(item.name)?", message: item.removeWords(botName: name), confirm: "Remove", retry: Copy.tryAgain) { await store.remove(item) }
    case .deleteRequest(let item):
      ConfirmSheet(title: item.deleteRequestTitle, message: item.deleteRequestWords(botName: name), confirm: "Delete", retry: Copy.tryAgain) { await store.deleteRequest(item) }
    case .deletePage(let page):
      ConfirmSheet(title: "Delete this page?", message: "Every version, its sharing and the link are removed now. The link will say “This page was deleted.”",
                   confirm: "Delete page", retry: Copy.tryAgain) { await store.change(page, .delete) }
    }
  }
}

struct LibraryTab: View {
  let bot: RosterBot
  let name: String
  let room: RoomStore
  let store: BotLibraryStore
  let desk: OutputDesk
  @Binding var sheet: LibrarySheet?
  @Binding var preview: URL?
  @Binding var saving: OpenedFile?
  let close: () -> Void
  let openGroup: (String) -> Void
  @State private var opening: String?
  @State private var problem: (id: String, words: String)?
  @Environment(\.openURL) private var openURL

  var body: some View {
    let pages = store.pages?.shown ?? []
    if !pages.isEmpty { pagesSection(pages) }
    if let items = store.items {
      ForEach(LibraryFile.grouped(items, zone: room.timeZone ?? .current), id: \.label) { group in
        Section(group.label) {
          ForEach(group.items) { item in row(item) }
        }
      }
      if items.isEmpty, pages.isEmpty, store.filesFresh {
        Section { Text("Files \(name) finds or makes appear here.").font(Typography.meta).foregroundStyle(Palette.muted).accessibilityIdentifier("library.empty") }
      }
    } else if store.filesError == nil {
      Section { Text("Looking through \(name)’s chats…").font(Typography.meta).foregroundStyle(Palette.muted) }
    }
    if store.filesError != nil, !store.filesFresh {
      Section {
        Text("Couldn’t load \(name)’s files.").font(Typography.meta).foregroundStyle(Palette.destructive)
        Button(store.filesBusy ? "Trying…" : Copy.tryAgain) { Task { await store.refresh() } }.foregroundStyle(Palette.primary).disabled(store.filesBusy)
          .accessibilityIdentifier("library.retry")
      }
    }
  }

  private func row(_ item: LibraryFile) -> some View {
    let label = room.runChats.first { $0.id == item.chatId }?.title
    return LibraryRow(symbol: item.url == nil ? "doc.text" : "arrow.up.right.square", name: item.name, line: item.line(place: label == name ? nil : label),
                      age: LibraryFile.age(item.created), problem: problem?.id == item.id ? problem?.words : nil, busy: opening == item.id, identifier: "library.item.\(item.id)",
                      open: { open(item) }) {
      if let source = item.url.map({ _ in item.source.flatMap { $0.isEmpty ? nil : $0 } ?? "the browser" }) {
        Button("Open in \(source)") { open(item) }
      } else {
        Button("Open") { open(item) }
        Button("Download") { download(item) }
      }
      if item.chatId == room.chatIds[bot.id] {
        Button("Open in chat", action: close)
      } else if let group = room.runChats.first(where: { $0.id == item.chatId })?.groupId {
        Button("Open in chat") { openGroup(group) }
      }
      if item.canRemove || item.canDeleteRequest { Divider() }
      if item.canRemove { Button("Remove from Library", role: .destructive) { sheet = .remove(item) } }
      if item.canDeleteRequest { Button("Delete everything this request made", role: .destructive) { sheet = .deleteRequest(item) } }
    }
  }

  private func pagesSection(_ pages: [BotPage]) -> some View {
    Section {
      ForEach(pages) { page in
        LibraryRow(symbol: "doc.text", name: page.title, line: page.line(), age: LibraryFile.age(page.updated), problem: nil,
                   busy: store.changingPage?.id == page.id, identifier: "library.page.\(page.id)",
                   open: page.status == .live && page.url != nil ? { desk.opened = .page(id: page.id, title: page.title) } : nil,
                   showsMenu: page.status == .live) {
          if page.url != nil { Button("Open") { desk.opened = .page(id: page.id, title: page.title) } }
          Button("Copy link") { store.say(MessagePasteboard.copy(page.link, as: .link).notice) }
          Menu {
            ForEach(PageVisibility.allCases, id: \.self) { who in
              let off = who == .network && store.pages?.networkAllowed == false
              Toggle(isOn: Binding(get: { page.visibility == who }, set: { _ in
                if page.visibility != who { Task { await store.change(page, .visibility(who)) } }
              })) {
                Text(who.label)
                Text(off ? PageVisibility.networkOff : who.help)
              }
              .disabled(off)
            }
          } label: {
            Text("Who can open")
            Text(page.visibility.short)
          }
          Button(page.keep ? "Let it expire" : "Keep this page") { Task { await store.change(page, .keep(!page.keep)) } }
          Divider()
          Button("Delete page…", role: .destructive) { sheet = .deletePage(page) }
        }
        .disabled(store.changingPage != nil)
      }
      if let problem = store.pageProblem { ProfileProblemText(problem) }
    } header: { Text("Pages") }
  }

  private func open(_ item: LibraryFile) {
    if let url = item.url { openURL(url); return }
    read(item) { file in
      if OpenedFiles.isHTML(file.name) { desk.opened = .html(file); return }
      do { preview = try room.botProfiles.outputs.write(file) } catch { problem = (item.id, "Couldn’t open this file. Try again.") }
    }
  }

  private func download(_ item: LibraryFile) { read(item) { saving = $0 } }

  private func read(_ item: LibraryFile, then: @escaping (OpenedFile) -> Void) {
    guard opening == nil else { return }
    opening = item.id
    problem = nil
    Task {
      let result = await room.botProfiles.outputs.file(item.id, named: item.name)
      opening = nil
      switch result {
      case .value(let file): then(file)
      case .failed(let message): problem = (item.id, message)
      case .dropped: break
      }
    }
  }
}

struct LibraryRow<Actions: View>: View {
  let symbol: String
  let name: String
  let line: String
  let age: String
  let problem: String?
  let busy: Bool
  let identifier: String
  let open: (() -> Void)?
  var showsMenu = true
  @ViewBuilder var actions: () -> Actions
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(spacing: 8) {
      if let open {
        Button(action: open) { words }.buttonStyle(.plain).disabled(busy)
          .accessibilityLabel(spoken).accessibilityIdentifier(identifier)
      } else {
        words.accessibilityElement().accessibilityLabel(spoken).accessibilityIdentifier(identifier)
      }
      if showsMenu {
        Menu(content: actions) {
          Image(systemName: "ellipsis").foregroundStyle(Palette.muted).frame(width: target, height: max(target, 40)).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .accessibilityLabel("More for \(name)")
        .accessibilityIdentifier("\(identifier).more")
      } else {
        Color.clear.frame(width: target, height: 1)
      }
    }
  }

  private var target: CGFloat {
    #if os(iOS)
    44
    #else
    32
    #endif
  }

  private var spoken: String { [name, problem ?? line, age].filter { !$0.isEmpty }.joined(separator: ", ") }

  private var words: some View {
    HStack(spacing: 12) {
      if !typeSize.isAccessibilitySize {
        Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Palette.muted).frame(width: 20).accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 2) {
        Text(name).font(Typography.body).foregroundStyle(open == nil ? Palette.muted : Palette.foreground)
          .lineLimit(typeSize.isAccessibilitySize ? 4 : 1).truncationMode(.middle)
        if let problem { ProfileProblemText(problem) }
        else {
          Text(typeSize.isAccessibilitySize && !age.isEmpty ? "\(line) · \(age)" : line).font(Typography.caption).foregroundStyle(Palette.muted)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
        }
      }
      .multilineTextAlignment(.leading)
      Spacer(minLength: 4)
      if busy { Text("Opening…").font(Typography.caption).foregroundStyle(Palette.muted).fixedSize() }
      else if !typeSize.isAccessibilitySize { Text(age).font(Typography.caption).monospacedDigit().foregroundStyle(Palette.muted).fixedSize() }
    }
    .frame(minHeight: 40)
    .contentShape(Rectangle())
  }
}
