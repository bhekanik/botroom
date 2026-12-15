import SwiftUI

public struct SkeletonBar: View {
  public var width: CGFloat?
  public var height: CGFloat
  public var cornerRadius: CGFloat
  @Environment(\.accessibilityReduceMotion) private var systemReduced
  @AppStorage("appearance.reduceMotion") private var appReduced = false

  public init(width: CGFloat? = nil, height: CGFloat = 12, cornerRadius: CGFloat = 6) {
    self.width = width
    self.height = height
    self.cornerRadius = cornerRadius
  }

  private var reduced: Bool { systemReduced || appReduced }

  public var body: some View {
    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
      .fill(Palette.accent)
      .frame(width: width, height: height)
      .phaseAnimator(reduced ? [0.68] : [0.45, 0.88]) { view, opacity in
        view.opacity(opacity)
      } animation: { _ in
        .easeInOut(duration: 1.05)
      }
      .accessibilityHidden(true)
  }
}

public struct TranscriptSkeleton: View {
  public init() {}

  public var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      VStack(alignment: .leading, spacing: 8) {
        SkeletonBar(width: 240, height: 13)
        SkeletonBar(width: 190, height: 13)
        SkeletonBar(width: 130, height: 13)
      }
      HStack {
        Spacer(minLength: 80)
        VStack(alignment: .trailing, spacing: 6) {
          SkeletonBar(width: 170, height: 42, cornerRadius: 21)
        }
      }
      VStack(alignment: .leading, spacing: 8) {
        SkeletonBar(width: 260, height: 13)
        SkeletonBar(width: 215, height: 13)
        SkeletonBar(width: 165, height: 13)
        SkeletonBar(width: 96, height: 13)
      }
    }
    .padding(.horizontal, 24)
    .padding(.vertical, 20)
    .frame(maxWidth: 728, maxHeight: .infinity, alignment: .bottomLeading)
    .frame(maxWidth: .infinity)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Reading messages…")
  }
}

public struct RosterSkeleton: View {
  public var rows: Int

  public init(rows: Int = 5) {
    self.rows = rows
  }

  public var body: some View {
    VStack(spacing: 14) {
      ForEach(0..<rows, id: \.self) { index in
        HStack(spacing: 12) {
          SkeletonBar(width: 44, height: 44, cornerRadius: 16)
          VStack(alignment: .leading, spacing: 7) {
            HStack {
              SkeletonBar(width: index.isMultiple(of: 2) ? 104 : 132, height: 14)
              Spacer()
              SkeletonBar(width: 34, height: 10)
            }
            SkeletonBar(width: index.isMultiple(of: 2) ? 200 : 168, height: 12)
          }
        }
        .padding(.vertical, 4)
      }
    }
    .padding(.horizontal, 24)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Loading bots…")
  }
}

public struct ProfileSkeleton: View {
  public init() {}

  public var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      SkeletonBar(width: 140, height: 14)
      SkeletonBar(width: 220, height: 12)
      SkeletonBar(width: 180, height: 12)
    }
    .padding(.vertical, 6)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Reading this bot…")
  }
}
