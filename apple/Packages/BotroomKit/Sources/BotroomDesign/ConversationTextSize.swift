import SwiftUI

public enum ConversationTextSize {
  public static let normal = 16
  public static let limits = 12...24

  public static func bounded(_ size: Int) -> Int { min(limits.upperBound, max(limits.lowerBound, size)) }

  public static func font(for size: Int) -> Font {
    .custom("Geist", size: CGFloat(bounded(size)), relativeTo: .body)
  }
}

extension EnvironmentValues {
  #if os(macOS)
  @Entry public var conversationFont: Font = ConversationTextSize.font(for: ConversationTextSize.normal)
  #else
  @Entry public var conversationFont: Font = Typography.body
  #endif
}
