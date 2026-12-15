import AuthenticationServices
import BotroomCore
import SwiftUI

@MainActor
final class PasskeySheet: NSObject, ASWebAuthenticationPresentationContextProviding {
  private var session: ASWebAuthenticationSession?

  func open(_ link: URL) async -> URL? {
    session?.cancel()
    return await withCheckedContinuation { (continuation: CheckedContinuation<URL?, Never>) in
      let once = Once(continuation)
      let session = ASWebAuthenticationSession(url: link, callback: .customScheme("botroom")) { url, _ in once.resume(url) }
      session.prefersEphemeralWebBrowserSession = true
      session.presentationContextProvider = self
      self.session = session
      if !session.start() { once.resume(nil) }
    }
  }

  func close() {
    session?.cancel()
    session = nil
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    #if os(iOS)
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first ?? ASPresentationAnchor()
    #else
    return NSApplication.shared.keyWindow ?? NSApplication.shared.mainWindow ?? ASPresentationAnchor()
    #endif
  }

  private final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<URL?, Never>?
    init(_ continuation: CheckedContinuation<URL?, Never>) { self.continuation = continuation }
    func resume(_ url: URL?) {
      lock.lock()
      let pending = continuation
      continuation = nil
      lock.unlock()
      pending?.resume(returning: url)
    }
  }
}

enum PasskeyStep: Equatable {
  case signedIn(code: String)
  case cancelled
  case refused(String)
}

extension PasskeySheet {
  func run(_ handoff: PasskeyHandoff, on address: BotroomAddress) async -> PasskeyStep {
    guard let url = await open(handoff.link(address)) else { return .cancelled }
    switch handoff.answer(url) {
    case .code(let code): return .signedIn(code: code)
    case .cancelled: return .cancelled
    case .foreign: return .refused(PasskeyHandoff.expired)
    }
  }
}
