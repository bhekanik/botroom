import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI

extension FaceSpec {
  var record: FaceRecord { FaceRecord(v: v, body: body.rawValue, color: color.rawValue, eyes: eyes.rawValue, eyeScale: eyeScale) }

  func shuffled() -> FaceSpec {
    FaceSpec(body: BodyID.allCases.filter { $0 != body }.randomElement() ?? body,
             color: ColorID.allCases.filter { $0 != color }.randomElement() ?? color,
             eyes: EyeStyle.allCases.randomElement() ?? eyes)
  }
}

struct FacePreview: View {
  let spec: FaceSpec
  let label: String
  var size: CGFloat = FaceSize.hero
  var activity: ActivityState = .idle
  var cycles = false
  @State private var step = 0
  @ReducedMotion private var reduceMotion
  private static let cycle: [ActivityState] = [.idle, .thinking, .done]

  var body: some View {
    ZStack {
      BotFace(spec: spec, size: size, activity: cycles ? Self.cycle[step] : activity, seed: "preview", label: label)
        .id(spec)
        .transition(.opacity)
    }
    .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: spec)
    .frame(width: size, height: size)
    .task(id: cycles) {
      step = 0
      while cycles, !Task.isCancelled {
        try? await Task.sleep(for: .seconds(2))
        if !Task.isCancelled { step = (step + 1) % Self.cycle.count }
      }
    }
  }
}

struct FaceChoices: View {
  @Binding var value: FaceSpec
  let seeded: FaceSpec
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      group("Body") {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 6), spacing: 4) {
          ForEach(BodyID.allCases, id: \.self) { body in
            choice(body.rawValue.capitalized, id: "face.body.\(body.rawValue)", selected: value.body == body) { value.body = body } content: {
              BotFace(spec: with { $0.body = body }, size: FaceSize.row)
            }
          }
        }
      }
      group("Colour") {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 6), spacing: 4) {
          ForEach(ColorID.allCases, id: \.self) { color in
            Button {
              Haptics.play(.selection)
              value.color = color
            } label: {
              Circle().fill(fill(color)).frame(width: 26, height: 26)
                .overlay { if edged(color) { Circle().strokeBorder(Palette.border) } }
                .padding(4)
                .overlay { if value.color == color { Circle().strokeBorder(Palette.foreground, lineWidth: 2) } }
                .frame(maxWidth: .infinity, minHeight: Self.target)
                .contentShape(Rectangle())
            }
            .buttonStyle(TactileIconStyle(scale: 0.9, hoverSize: 34, hoverOpacity: 0.55))
            .help(color.rawValue.capitalized)
            .accessibilityLabel(color.rawValue.capitalized)
            .accessibilityAddTraits(value.color == color ? [.isSelected] : [])
            .accessibilityIdentifier("face.color.\(color.rawValue)")
          }
        }
      }
      group("Eyes") {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 6), spacing: 4) {
          ForEach(EyeStyle.allCases, id: \.self) { eyes in
            choice("\(eyes.rawValue.capitalized) eyes", id: "face.eyes.\(eyes.rawValue)", selected: value.eyes == eyes) { value.eyes = eyes } content: {
              BotFace(spec: with { $0.eyes = eyes }, size: FaceSize.row)
            }
          }
        }
      }
      HStack(spacing: 12) {
        Button {
          Haptics.play(.tap)
          value = value.shuffled()
        } label: { Label("Shuffle", systemImage: "shuffle").padding(.horizontal, 10).frame(minHeight: Self.target).contentShape(Rectangle()) }
          .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 10))
          .accessibilityIdentifier("face.shuffle")
        Button {
          Haptics.play(.soft)
          value = seeded
        } label: { Label("Reset", systemImage: "arrow.counterclockwise").padding(.horizontal, 10).frame(minHeight: Self.target).contentShape(Rectangle()) }
          .buttonStyle(TactilePressStyle(scale: 0.96, hoverCornerRadius: 10))
          .disabled(value == seeded)
          .opacity(value == seeded ? 0.4 : 1)
          .accessibilityIdentifier("face.reset")
      }
      .font(Typography.meta)
      .foregroundStyle(Palette.muted)
    }
  }

  #if os(iOS)
  private static let target: CGFloat = 44
  #else
  private static let target: CGFloat = 32
  #endif

  private func with(_ change: (inout FaceSpec) -> Void) -> FaceSpec {
    var next = value
    change(&next)
    return next
  }

  private func fill(_ color: ColorID) -> Color {
    let rgba = FacePalette.shared.body(color, theme: scheme == .dark ? .dark : .light)
    return Color(.sRGB, red: rgba.red, green: rgba.green, blue: rgba.blue, opacity: rgba.alpha)
  }

  private func edged(_ color: ColorID) -> Bool { FacePalette.shared.edge(color, theme: scheme == .dark ? .dark : .light) != nil }

  private func group(_ title: String, @ViewBuilder content: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(title).font(Typography.caption).foregroundStyle(Palette.muted).accessibilityAddTraits(.isHeader)
      content()
    }
    .accessibilityElement(children: .contain)
  }

  private func choice(_ label: String, id: String, selected: Bool, choose: @escaping () -> Void, @ViewBuilder content: () -> some View) -> some View {
    Button {
      Haptics.play(.selection)
      choose()
    } label: {
      content()
        .frame(maxWidth: .infinity, minHeight: Self.target + 4)
        .background(selected ? Palette.accent : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay { if selected { RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.input, lineWidth: 1) } }
        .contentShape(Rectangle())
    }
    .buttonStyle(TactilePressStyle(scale: 0.92, hoverCornerRadius: 10, hoverOpacity: selected ? 0 : 0.65))
    .help(label)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
    .accessibilityAddTraits(selected ? [.isButton, .isSelected] : [.isButton])
    .accessibilityIdentifier(id)
  }
}
