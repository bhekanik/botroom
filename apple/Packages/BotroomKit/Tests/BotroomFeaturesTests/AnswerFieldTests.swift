#if os(macOS)
import AppKit
import SwiftUI
import Testing
@testable import BotroomDesign
@testable import BotroomFeatures

@MainActor @Suite(.serialized) struct AnswerFieldTests {
  @Test func returnLeavesACompositionAloneAddsALineAndSavesOnlyWithCommand() {
    #expect(ReturnKey.effect(composing: true, command: false) == .leave)
    #expect(ReturnKey.effect(composing: true, command: true) == .leave)
    #expect(ReturnKey.effect(composing: false, command: false) == .newLine)
    #expect(ReturnKey.effect(composing: false, command: true) == .save)
  }

  @MainActor @Observable final class Box { var entry = ""; var saves = 0 }

  private struct Field: View {
    @Bindable var box: Box
    var body: some View { AnswerField(question: "Which day?", placeholder: "Your answer", entry: $box.entry) { box.saves += 1 }.padding() }
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["ANSWER_FIELD_KEYS"] == "1"))
  func aRealFieldKeepsACompositionAndSavesOnCommandReturn() async throws {
    NSApplication.shared.setActivationPolicy(.accessory)
    let box = Box()
    let window = NSPanel(contentRect: NSRect(x: 40, y: 40, width: 360, height: 160), styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.contentView = NSHostingView(rootView: Field(box: box))
    window.makeKeyAndOrderFront(nil)
    defer { window.close() }
    try await settle()
    window.selectNextKeyView(nil)
    try await settle()
    let editor = try #require(window.firstResponder as? NSTextView)
    try #require(NSApp.keyWindow === window)
    editor.setMarkedText("にほん", selectedRange: NSRange(location: 3, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
    #expect(editor.hasMarkedText())
    try await press(window, [])
    #expect(box.saves == 0)
    editor.unmarkText()
    editor.setMarkedText("にほん", selectedRange: NSRange(location: 3, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
    try await press(window, .command)
    #expect(box.saves == 0)
    editor.unmarkText()
    editor.string = ""
    editor.insertText("Friday", replacementRange: editor.selectedRange())
    try await press(window, [])
    #expect(box.saves == 0 && editor.string.contains("\n"))
    try await press(window, .command)
    #expect(box.saves == 1)
  }

  private func settle() async throws { for _ in 0..<6 { try await Task.sleep(for: .milliseconds(50)) } }

  private func press(_ window: NSWindow, _ flags: NSEvent.ModifierFlags) async throws {
    let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime,
                                              windowNumber: window.windowNumber, context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36))
    if !(flags.contains(.command) && window.performKeyEquivalent(with: event)) { window.sendEvent(event) }
    try await settle()
  }
}
#endif
