import BotroomCore
import BotroomDesign
import SwiftUI

struct DoctorSettingsRow: View {
  let room: RoomStore
  let doctor: DoctorGlance
  @AppStorage(DoctorSeen.key) private var seen = 0.0

  private var count: Int { doctor.count(seen: seen) }

  var body: some View {
    SettingsPageLink {
      DoctorView(room: room)
    } label: {
      LabeledContent {
        if count > 0 {
          Text("\(count)")
            .font(Typography.caption.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(Palette.onDestructive)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(Palette.destructiveFill, in: Capsule())
        }
      } label: {
        SettingsRowLabel(
          title: "Doctor",
          systemImage: "stethoscope",
          color: count > 0 ? .pink : .teal
        )
      }
    }
    .accessibilityLabel(count > 0 ? "Doctor, \(count) \(count == 1 ? "needs a look" : "need a look")" : "Doctor")
    .accessibilityIdentifier("settings.doctor")
  }
}
