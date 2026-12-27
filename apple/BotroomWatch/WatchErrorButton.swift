import SwiftUI

struct WatchErrorButton: View {
  let message: String
  let dismiss: () -> Void

  var body: some View {
    Button(action: dismiss) {
      HStack(alignment: .top, spacing: 6) {
        Text(message)
          .font(.caption2)
          .foregroundStyle(.orange)
          .frame(maxWidth: .infinity)
          .multilineTextAlignment(.center)
        Image(systemName: "xmark")
          .font(.system(size: 10, weight: .semibold))
          .foregroundStyle(.secondary)
          .accessibilityHidden(true)
      }
      .padding(.vertical, 6)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityHint("Dismisses this message")
  }
}
