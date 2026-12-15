import Foundation
import Testing
@testable import BotroomCore

@Suite struct SealedDocumentPolicyTests {
  private let html = Data("<p>Hi</p>".utf8)

  @Test func theServersOwnPoliciesAreAccepted() {
    let card = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts"
    let live = "default-src 'none'; script-src 'nonce-abc123'; worker-src blob:; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
    #expect(SealedDocument(html: html, policy: card) != nil)
    #expect(SealedDocument(html: html, policy: live) != nil)
    #expect(SealedDocument.file(html) != nil)
  }

  @Test func aPolicyThatCanReachTheNetworkIsRefused() {
    for leak in ["img-src *", "img-src https://evil.example", "script-src https:", "style-src 'self'", "font-src http:", "media-src wss://evil.example", "worker-src *", "frame-src https:"] {
      #expect(SealedDocument(html: html, policy: "default-src 'none'; \(leak); sandbox allow-scripts") == nil, "\(leak)")
    }
  }
}
