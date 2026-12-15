import BotroomCore
import SwiftUI

@MainActor @Observable
final class PanelRequests {
  struct Request: Equatable {
    let botId: String
    let tab: ProfileTab
  }
  var pending: Request?
}

struct FindInBot: Equatable {
  let owner: ObjectIdentifier
  let run: @MainActor (String) -> Void
  nonisolated static func == (a: Self, b: Self) -> Bool { a.owner == b.owner }
}

extension EnvironmentValues {
  @Entry var findInBot: FindInBot? = nil
}
