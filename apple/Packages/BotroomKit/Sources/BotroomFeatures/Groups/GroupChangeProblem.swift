import BotroomDesign
import SwiftUI

struct GroupChangeProblem: View {
  let message: String
  let fresh: Bool
  let busy: Bool
  let check: () async -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(message).font(Typography.meta).foregroundStyle(Palette.destructive)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("group.problem")
      if !fresh {
        Button("Check again") { Task { await check() } }
          .disabled(busy).foregroundStyle(Palette.primary)
          .accessibilityIdentifier("group.checkAgain")
      }
    }
  }
}
