import AuthenticationServices
import BotroomCore
import SwiftUI

@MainActor @Observable
final class BrowserSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
  private(set) var isOpen = false
  @ObservationIgnored private var session: ASWebAuthenticationSession?
  @ObservationIgnored private var listener: SignInCallbackListener?
  @ObservationIgnored private var visit = 0

  func open(_ link: URL, found: (@MainActor (SecretText) -> Void)? = nil, closed: (@MainActor () -> Void)? = nil) {
    close()
    visit += 1
    let mine = visit
    #if os(iOS)
    if let found {
      let listener = SignInCallbackListener(link: link) { callback in
        Task { @MainActor [weak self] in
          guard let self, mine == self.visit else { return }
          self.close()
          found(callback.secret)
        }
      }
      listener.start()
      self.listener = listener
    }
    #endif
    let session = ASWebAuthenticationSession(url: link, callback: .customScheme("botroom")) { _, _ in
      Task { @MainActor [weak self] in
        guard let self, mine == self.visit else { return }
        self.close()
        closed?()
      }
    }
    session.presentationContextProvider = self
    self.session = session
    isOpen = session.start()
    if !isOpen { close() }
  }

  func close() {
    visit += 1
    listener?.stop()
    listener = nil
    session?.cancel()
    session = nil
    isOpen = false
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    #if os(iOS)
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first ?? ASPresentationAnchor()
    #else
    return NSApplication.shared.keyWindow ?? NSApplication.shared.mainWindow ?? ASPresentationAnchor()
    #endif
  }
}
