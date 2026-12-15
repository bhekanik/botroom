import BotroomCore
import BotroomDesign
import SwiftUI

struct WhatBotSawSelection: Identifiable { let id: String }

struct WhatBotSawSheet: View {
  let groupId: String
  let runId: String
  let room: RoomStore
  let calendar: Calendar
  @State private var result: GroupWindowRead?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Group {
        switch result {
        case .window(let window): list(window)
        case .nothingSaved: message("Nothing was saved for this reply.")
        case .failed:
          VStack(spacing: 12) {
            message("Could not read what this bot was given.")
            Button(Copy.tryAgain) { Task { await read() } }.foregroundStyle(Palette.primary)
          }
        case nil: message("Reading what it was given.")
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Palette.background)
      .navigationTitle(GroupWords.saw)
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(Copy.done) { dismiss() }.accessibilityIdentifier("group.saw.done") } }
    }
    .foregroundStyle(Palette.foreground)
    #if os(macOS)
    .frame(width: 480, height: 600)
    #endif
    .task(id: runId) { await read() }
  }

  private func list(_ window: GroupWindow) -> some View {
    Form {
      Section {
        VStack(alignment: .leading, spacing: 6) {
          Text("What \(window.botName) was given for this reply\(window.askedBy.map { ", asked by \($0)" } ?? "").")
          Text(note(window)).font(Typography.caption).foregroundStyle(Palette.muted)
        }
        .accessibilityElement(children: .combine).accessibilityIdentifier("group.saw.summary")
      }
      .listRowBackground(Color.clear)
      Section {
        ForEach(window.shown) { line($0, window: window) }
      } header: {
        GroupSectionTitle("Messages it was given")
      }
      .groupRow()
      if window.leftOutCount > 0 {
        Section {
          ForEach(window.leftOut) { line($0, window: window, clip: true) }
        } header: {
          GroupSectionTitle("Left out")
        } footer: {
          if window.leftOutCount > window.leftOut.count { GroupSectionNote { Text("And \(window.leftOutCount - window.leftOut.count) earlier.") } }
        }
        .groupRow()
      }
      Section {
        if window.memory.allowed.isEmpty { Text("It had none to use.").foregroundStyle(Palette.muted) }
        ForEach(window.memory.allowed) { mark($0.title, "checkmark") }
      } header: {
        GroupSectionTitle("Its own memory here")
      } footer: {
        GroupSectionNote { Text("Notes everyone in this group can see.") }
      }
      .groupRow()
      Section {
        ForEach(window.memory.withheld, id: \.self) { mark($0, "xmark") }
      } header: {
        GroupSectionTitle("Never loaded in a group.")
      }
      .groupRow()
    }
    .groupForm()
    .font(Typography.meta)
    .textSelection(.enabled)
  }

  private func note(_ window: GroupWindow) -> String {
    window.leftOutCount > 0
      ? "\(window.total) messages in range. \(window.shown.count) shown to \(window.botName), \(window.leftOutCount) left out."
      : "\(window.total) messages in range. All shown to \(window.botName)."
  }

  @ViewBuilder private func line(_ message: GroupWindow.Message, window: GroupWindow, clip: Bool = false) -> some View {
    if message.kind == "system" {
      Text("\(message.text) · \(when(message.at))").font(Typography.caption).foregroundStyle(Palette.muted)
    } else {
      VStack(alignment: .leading, spacing: 4) {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 8) { byline(message, window: window) }
          VStack(alignment: .leading, spacing: 2) { byline(message, window: window) }
        }
        .font(Typography.caption).foregroundStyle(Palette.muted)
        Text(message.text).lineLimit(clip ? 1 : nil).fixedSize(horizontal: false, vertical: true)
      }
      .padding(.vertical, 2)
      .accessibilityElement(children: .combine)
    }
  }

  @ViewBuilder private func byline(_ message: GroupWindow.Message, window: GroupWindow) -> some View {
    Text(message.kind == "bot" ? "\(message.author) (bot)" : message.author).foregroundStyle(Palette.foreground)
    Text(when(message.at)).monospacedDigit()
    if message.toBot { Text("Asked \(window.botName)") }
  }

  private func mark(_ text: String, _ symbol: String) -> some View {
    Label { Text(text).fixedSize(horizontal: false, vertical: true) } icon: {
      Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).foregroundStyle(Palette.muted)
    }
  }

  private func message(_ text: String) -> some View {
    Text(text).font(Typography.body).foregroundStyle(Palette.muted).padding()
  }

  private func when(_ at: Double) -> String {
    DayCaption.text(Date(timeIntervalSince1970: at / 1000), calendar: calendar)
  }

  private func read() async {
    result = nil
    let next = await room.groups.window(groupId: groupId, runId: runId)
    if !Task.isCancelled { result = next }
  }
}
